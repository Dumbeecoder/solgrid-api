const express = require('express');
const router = express.Router();
const supabase = require('../db');
const TIERS = { 'sol-fast': { multiplier: 1.0 }, 'sol-full': { multiplier: 1.5 }, 'sol-archive': { multiplier: 2.0 } };

router.post('/register', async (req, res) => {
  try {
    const { wallet, nodeType, timestamp, referralCode } = req.body;
    if (!wallet || !timestamp) return res.status(400).json({ error: 'Missing required fields' });
    const { data: existing } = await supabase.from('nodes').select('id').eq('wallet', wallet).single();
    if (existing) return res.json({ nodeId: existing.id, message: 'Node already registered' });
    const { data: node, error } = await supabase.from('nodes').insert({ wallet, node_type: nodeType || 'sol-full', status: 'pending', points: 0, referral_code: referralCode || null }).select().single();
    if (error) throw error;
    if (referralCode) {
      const { data: referrer } = await supabase.from('nodes').select('id, wallet, points').eq('wallet', referralCode).single();
      if (referrer) {
        await supabase.from('nodes').update({ points: (referrer.points || 0) + 50 }).eq('id', referrer.id);
        await supabase.from('referral_earnings').insert({ referrer_wallet: referrer.wallet, referred_wallet: wallet, bonus_points: 50 });
      }
    }
    res.json({ nodeId: node.id, message: 'Node registered successfully' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/:nodeId/challenge', async (req, res) => {
  try {
    const { data: node } = await supabase.from('nodes').select('id').eq('id', req.params.nodeId).single();
    if (!node) return res.status(404).json({ error: 'Node not found' });
    const types = ['slot-hash', 'current-slot', 'latest-blockhash'];
    const type = types[Math.floor(Math.random() * types.length)];
    const slot = Math.floor(Math.random() * 300000000);
    const { data: challenge, error } = await supabase.from('challenges').insert({ node_id: req.params.nodeId, type, slot, expires_at: new Date(Date.now() + 60000).toISOString() }).select().single();
    if (error) throw error;
    res.json({ id: challenge.id, type: challenge.type, slot: challenge.slot, expiresAt: challenge.expires_at });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/proof', async (req, res) => {
  try {
    const { nodeId, challengeId, answer, queryTimeMs } = req.body;
    const { data: challenge } = await supabase.from('challenges').select('*').eq('id', challengeId).single();
    if (!challenge) return res.status(404).json({ error: 'Challenge not found' });
    if (new Date() > new Date(challenge.expires_at)) return res.json({ passed: false, points: 0, message: 'Challenge expired' });
    const passed = queryTimeMs < 5000;
    const { data: node } = await supabase.from('nodes').select('points, total_challenges, passed_challenges, node_type').eq('id', nodeId).single();
    const tier = TIERS[node.node_type] || TIERS['sol-full'];
    const base = passed ? (queryTimeMs < 200 ? 15 : queryTimeMs < 500 ? 12 : queryTimeMs < 1000 ? 10 : 7) : 0;
    const pts = Math.floor(base * tier.multiplier);
    await supabase.from('challenges').update({ answer, passed, query_time_ms: queryTimeMs }).eq('id', challengeId);
    await supabase.from('nodes').update({ points: (node.points || 0) + pts, total_challenges: (node.total_challenges || 0) + 1, passed_challenges: (node.passed_challenges || 0) + (passed ? 1 : 0), status: 'synced', last_seen: new Date().toISOString() }).eq('id', nodeId);
    res.json({ passed, points: pts, totalPoints: (node.points || 0) + pts, message: passed ? `Challenge passed +${pts} pts` : 'Challenge failed' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/', async (req, res) => {
  try {
    const { data: nodes, error } = await supabase.from('nodes').select('id, wallet, node_type, status, points, registered_at, last_seen, total_challenges, passed_challenges').order('points', { ascending: false });
    if (error) throw error;
    res.json(nodes.map((n, i) => ({ ...n, rank: i + 1, passRate: n.total_challenges > 0 ? ((n.passed_challenges / n.total_challenges) * 100).toFixed(1) : null, uptimeHours: ((new Date(n.last_seen) - new Date(n.registered_at)) / 3600000).toFixed(1) })));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/wallet/:wallet', async (req, res) => {
  try {
    const { data: node } = await supabase.from('nodes').select('*').eq('wallet', req.params.wallet).single();
    if (!node) return res.status(404).json({ error: 'Node not found' });
    const { data: all } = await supabase.from('nodes').select('points');
    const total = all.reduce((s, n) => s + (n.points || 0), 0);
    const pool = parseFloat(process.env.WEEK1_POOL_SOL || 5);
    const fee = parseFloat(process.env.PROTOCOL_FEE_PCT || 10) / 100;
    const share = total > 0 ? node.points / total : 0;
    res.json({ ...node, estimatedSol: (share * pool * (1 - fee)).toFixed(4), share: (share * 100).toFixed(2) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
