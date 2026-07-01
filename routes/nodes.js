const express = require('express');
const router  = express.Router();
const crypto  = require('crypto');
const db      = require('../db');

// ─── helpers ────────────────────────────────────────────────────────────────

function uuid() {
  return crypto.randomUUID();
}

function challengeTypes() {
  return ['slot-hash', 'block-hash', 'current-slot'];
}

function pickChallenge() {
  const types = challengeTypes();
  return types[Math.floor(Math.random() * types.length)];
}

// Tier from SGRID holding (placeholder — real check via Anchor once token is live)
function getTier(sgridHeld = 0) {
  if (sgridHeld >= 20_000_000) return 'validator';
  if (sgridHeld >= 5_000_000)  return 'pro';
  return 'starter';
}

function getMultiplier(tier) {
  return { validator: 2, pro: 1.5, starter: 1 }[tier] || 1;
}

// ─── POST /api/nodes/register ────────────────────────────────────────────────
// Called by the prover on startup
router.post('/register', async (req, res) => {
  try {
    const { wallet, nodeType, signature, timestamp } = req.body;
    if (!wallet || !signature) return res.status(400).json({ error: 'wallet and signature required' });

    // Upsert node — if wallet+nodeType already registered, return existing nodeId
    const { data: existing } = await db
      .from('nodes')
      .select('id, status')
      .eq('wallet', wallet)
      .eq('node_type', nodeType)
      .single();

    if (existing) {
      // Mark back online
      await db.from('nodes').update({
        status: 'online',
        last_seen: new Date().toISOString()
      }).eq('id', existing.id);

      return res.json({ nodeId: existing.id, message: 'node re-registered' });
    }

    // New node
    const nodeId = uuid();
    const { error } = await db.from('nodes').insert({
      id:            nodeId,
      wallet,
      node_type:     nodeType || 'sol-full',
      status:        'online',
      tier:          getTier(0),
      points:        0,
      uptime_pct:    100,
      pass_rate:     100,
      total_checks:  0,
      passed_checks: 0,
      last_seen:     new Date().toISOString(),
      registered_at: new Date().toISOString(),
      // referral tracking
      referrer_wallet: req.body.ref || null
    });

    if (error) throw error;
    res.json({ nodeId, message: 'registered successfully' });

  } catch (err) {
    console.error('register error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/nodes/:nodeId/challenge ────────────────────────────────────────
router.get('/:nodeId/challenge', async (req, res) => {
  try {
    const { nodeId } = req.params;

    // Update last_seen + status
    await db.from('nodes').update({
      status:    'online',
      last_seen: new Date().toISOString()
    }).eq('id', nodeId);

    // Generate challenge
    const challengeId = uuid();
    const type        = pickChallenge();
    const expiresAt   = Math.floor(Date.now() / 1000) + 120; // 2 min to answer

    // Pick a recent slot to verify (last ~500 slots = ~4 min window)
    const slot = type !== 'current-slot'
      ? Math.floor(Math.random() * 500) // offset from latest — prover resolves
      : 0;

    const { error } = await db.from('challenges').insert({
      id:         challengeId,
      node_id:    nodeId,
      type,
      slot,
      expires_at: expiresAt,
      answered:   false,
      created_at: new Date().toISOString()
    });

    if (error) throw error;

    res.json({ id: challengeId, type, slot, expiresAt });

  } catch (err) {
    console.error('challenge error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/nodes/proof ───────────────────────────────────────────────────
router.post('/proof', async (req, res) => {
  try {
    const { nodeId, wallet, challengeId, answer, signature, queryTimeMs, timestamp } = req.body;
    if (!nodeId || !challengeId || !answer) {
      return res.status(400).json({ error: 'nodeId, challengeId, answer required' });
    }

    // Fetch challenge
    const { data: challenge, error: cErr } = await db
      .from('challenges')
      .select('*')
      .eq('id', challengeId)
      .eq('node_id', nodeId)
      .single();

    if (cErr || !challenge) return res.status(404).json({ error: 'challenge not found' });
    if (challenge.answered)  return res.status(409).json({ error: 'already answered' });

    const now = Math.floor(Date.now() / 1000);
    const expired = now > challenge.expires_at;

    // Mark challenge answered regardless
    await db.from('challenges').update({
      answered:    true,
      answer,
      passed:      !expired,
      answered_at: new Date().toISOString()
    }).eq('id', challengeId);

    if (expired) {
      await incrementChecks(nodeId, false);
      return res.json({ passed: false, points: 0, totalPoints: 0, message: 'challenge expired' });
    }

    // Fetch node for tier multiplier
    const { data: node } = await db.from('nodes').select('*').eq('id', nodeId).single();
    const multiplier = getMultiplier(node?.tier || 'starter');
    const basePoints = 10;
    const earned     = Math.round(basePoints * multiplier);

    // Add points
    const newTotal = (node?.points || 0) + earned;
    await incrementChecks(nodeId, true, earned, newTotal);

    // Credit referrer 10% if they have one
    if (node?.referrer_wallet) {
      await creditReferrer(node.referrer_wallet, earned);
    }

    res.json({ passed: true, points: earned, totalPoints: newTotal, message: 'proof accepted' });

  } catch (err) {
    console.error('proof error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/nodes — all nodes (explorer) ──────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { data, error } = await db
      .from('nodes')
      .select('id, wallet, node_type, status, tier, points, uptime_pct, pass_rate, last_seen, registered_at')
      .order('points', { ascending: false });

    if (error) throw error;

    // Mark nodes offline if not seen in 10 min
    const cutoff = Date.now() - 10 * 60 * 1000;
    const nodes  = (data || []).map(n => ({
      ...n,
      status: new Date(n.last_seen).getTime() < cutoff ? 'offline' : n.status
    }));

    res.json(nodes);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/nodes/:nodeId — single node health ─────────────────────────────
router.get('/:nodeId', async (req, res) => {
  try {
    const { data, error } = await db
      .from('nodes')
      .select('*')
      .eq('id', req.params.nodeId)
      .single();

    if (error || !data) return res.status(404).json({ error: 'node not found' });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function incrementChecks(nodeId, passed, earned = 0, newTotal = 0) {
  const { data: node } = await db.from('nodes').select('total_checks, passed_checks, points').eq('id', nodeId).single();
  const total  = (node?.total_checks  || 0) + 1;
  const pass   = (node?.passed_checks || 0) + (passed ? 1 : 0);
  const pRate  = Math.round((pass / total) * 100);

  await db.from('nodes').update({
    total_checks:  total,
    passed_checks: pass,
    pass_rate:     pRate,
    points:        passed ? newTotal : (node?.points || 0),
    last_seen:     new Date().toISOString()
  }).eq('id', nodeId);
}

async function creditReferrer(referrerWallet, nodePoints) {
  const bonus = Math.round(nodePoints * 0.10);
  if (bonus < 1) return;

  // Find referrer's node(s) and add bonus
  const { data: refNodes } = await db.from('nodes').select('id, points').eq('wallet', referrerWallet);
  if (!refNodes || refNodes.length === 0) return;

  // Credit the referrer's primary node
  const ref = refNodes[0];
  await db.from('nodes').update({ points: ref.points + bonus }).eq('id', ref.id);
}

module.exports = router;
