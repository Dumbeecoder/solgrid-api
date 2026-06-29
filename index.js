require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const { Connection, PublicKey } = require('@solana/web3.js');
const nacl = require('tweetnacl');
const bs58 = require('bs58');

const app = express();
app.use(cors());
app.use(express.json());

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

const solana = new Connection('https://api.mainnet-beta.solana.com');

// ── REGISTER NODE ──────────────────────────────────────────
app.post('/api/nodes/register', async (req, res) => {
  try {
    const { wallet, nodeType, signature, timestamp } = req.body;

    if (!wallet || !signature || !timestamp) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Verify signature
    const message = `solgrid-register:${wallet}:${nodeType}:${timestamp}`;
    const verified = verifySignature(wallet, message, signature);
    if (!verified) {
      return res.status(401).json({ error: 'Invalid signature' });
    }

    // Check if node already exists for this wallet
    const { data: existing } = await supabase
      .from('nodes')
      .select('id, status')
      .eq('wallet', wallet)
      .single();

    if (existing) {
      return res.json({ nodeId: existing.id, message: 'Node already registered' });
    }

    // Create new node
    const { data: node, error } = await supabase
      .from('nodes')
      .insert({
        wallet,
        node_type: nodeType || 'sol-full',
        status: 'pending'
      })
      .select()
      .single();

    if (error) throw error;

    res.json({ nodeId: node.id, message: 'Node registered successfully' });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET CHALLENGE ───────────────────────────────────────────
app.get('/api/nodes/:nodeId/challenge', async (req, res) => {
  try {
    const { nodeId } = req.params;

    // Verify node exists
    const { data: node, error: nodeError } = await supabase
      .from('nodes')
      .select('id, status')
      .eq('id', nodeId)
      .single();

    if (nodeError || !node) {
      return res.status(404).json({ error: 'Node not found' });
    }

    // Get current Solana slot
    const slot = await solana.getSlot();
    const randomOffset = Math.floor(Math.random() * 1000);
    const targetSlot = slot - randomOffset;

    const challengeTypes = ['slot-hash', 'current-slot', 'latest-blockhash'];
    const type = challengeTypes[Math.floor(Math.random() * challengeTypes.length)];

    const expiresAt = new Date(Date.now() + 60000); // 1 minute to answer

    const { data: challenge, error } = await supabase
      .from('challenges')
      .insert({
        node_id: nodeId,
        type,
        slot: targetSlot,
        expires_at: expiresAt.toISOString()
      })
      .select()
      .single();

    if (error) throw error;

    res.json({
      id: challenge.id,
      type: challenge.type,
      slot: challenge.slot,
      expiresAt: challenge.expires_at
    });
  } catch (err) {
    console.error('Challenge error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── SUBMIT PROOF ────────────────────────────────────────────
app.post('/api/nodes/proof', async (req, res) => {
  try {
    const { nodeId, wallet, challengeId, answer, signature, queryTimeMs, timestamp } = req.body;

    // Get challenge
    const { data: challenge, error: challengeError } = await supabase
      .from('challenges')
      .select('*')
      .eq('id', challengeId)
      .single();

    if (challengeError || !challenge) {
      return res.status(404).json({ error: 'Challenge not found' });
    }

    // Check expiry
    if (new Date() > new Date(challenge.expires_at)) {
      return res.json({ passed: false, points: 0, message: 'Challenge expired' });
    }

    // Verify signature
    const message = `solgrid-proof:${nodeId}:${challengeId}:${answer}:${timestamp}`;
    const verified = verifySignature(wallet, message, signature);
    if (!verified) {
      return res.status(401).json({ error: 'Invalid signature' });
    }

    // Verify answer against Solana
    const passed = await verifyAnswer(challenge.type, challenge.slot, answer, queryTimeMs);

    // Award points
    const pointsEarned = passed ? calculatePoints(queryTimeMs) : 0;

    // Update challenge
    await supabase.from('challenges').update({
      answer,
      passed,
      query_time_ms: queryTimeMs
    }).eq('id', challengeId);

    // Update node
    const { data: node } = await supabase
      .from('nodes')
      .select('points, total_challenges, passed_challenges')
      .eq('id', nodeId)
      .single();

    await supabase.from('nodes').update({
      points: (node.points || 0) + pointsEarned,
      total_challenges: (node.total_challenges || 0) + 1,
      passed_challenges: (node.passed_challenges || 0) + (passed ? 1 : 0),
      status: 'synced',
      last_seen: new Date().toISOString()
    }).eq('id', nodeId);

    const updatedPoints = (node.points || 0) + pointsEarned;

    res.json({
      passed,
      points: pointsEarned,
      totalPoints: updatedPoints,
      message: passed ? 'Challenge passed' : 'Challenge failed'
    });
  } catch (err) {
    console.error('Proof error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── STATS ───────────────────────────────────────────────────
app.get('/api/stats', async (req, res) => {
  try {
    const { data: nodes } = await supabase
      .from('nodes')
      .select('points, total_challenges, passed_challenges, status');

    const activeNodes = nodes ? nodes.filter(n => n.status === 'synced').length : 0;
    const totalPoints = nodes ? nodes.reduce((sum, n) => sum + (n.points || 0), 0) : 0;
    const totalChallenges = nodes ? nodes.reduce((sum, n) => sum + (n.total_challenges || 0), 0) : 0;
    const totalPassed = nodes ? nodes.reduce((sum, n) => sum + (n.passed_challenges || 0), 0) : 0;
    const passRate = totalChallenges > 0 ? ((totalPassed / totalChallenges) * 100).toFixed(1) : null;

    res.json({
      activeNodes,
      totalPoints,
      passRate,
      weeklyPool: parseFloat(process.env.WEEK1_POOL_SOL),
      nextSnapshot: getNextSunday()
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── ALL NODES ───────────────────────────────────────────────
app.get('/api/nodes', async (req, res) => {
  try {
    const { data: nodes, error } = await supabase
      .from('nodes')
      .select('id, wallet, node_type, status, points, registered_at, last_seen')
      .order('points', { ascending: false });

    if (error) throw error;

    // Calculate uptime in hours
    const nodesWithUptime = nodes.map(n => ({
      ...n,
      uptime: getUptimeHours(n.registered_at, n.last_seen)
    }));

    res.json(nodesWithUptime);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── REWARDS ─────────────────────────────────────────────────
app.get('/api/rewards/:wallet', async (req, res) => {
  try {
    const { wallet } = req.params;

    const { data: node } = await supabase
      .from('nodes')
      .select('points')
      .eq('wallet', wallet)
      .single();

    if (!node) return res.json({ estimatedSol: 0, points: 0 });

    const { data: allNodes } = await supabase
      .from('nodes')
      .select('points');

    const totalPoints = allNodes.reduce((sum, n) => sum + (n.points || 0), 0);
    const poolSol = parseFloat(process.env.WEEK1_POOL_SOL);
    const protocolFee = parseFloat(process.env.PROTOCOL_FEE_PCT) / 100;
    const distributablePool = poolSol * (1 - protocolFee);

    const share = totalPoints > 0 ? node.points / totalPoints : 0;
    const estimatedSol = (share * distributablePool).toFixed(4);

    res.json({ estimatedSol, points: node.points, totalPoints });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── HELPERS ─────────────────────────────────────────────────
function verifySignature(wallet, message, signatureB64) {
  try {
    const pubkeyBytes = bs58.default.decode(wallet);
    const messageBytes = Buffer.from(message);
    const sigBytes = Buffer.from(signatureB64, 'base64');
    return nacl.sign.detached.verify(messageBytes, sigBytes, pubkeyBytes);
  } catch (e) {
    return false;
  }
}

async function verifyAnswer(type, slot, answer, queryTimeMs) {
  try {
    if (queryTimeMs > 5000) return false; // Too slow

    if (type === 'current-slot') {
      const currentSlot = await solana.getSlot();
      const answerSlot = parseInt(answer);
      return Math.abs(currentSlot - answerSlot) < 100;
    }

    if (type === 'slot-hash' || type === 'block-hash') {
      const block = await solana.getBlock(slot, {
        maxSupportedTransactionVersion: 0,
        transactionDetails: 'none'
      });
      return block && block.blockhash === answer;
    }

    if (type === 'latest-blockhash') {
      const [blockhash] = answer.split(':');
      const result = await solana.getLatestBlockhash('finalized');
      return result && Math.abs(result.lastValidBlockHeight - parseInt(answer.split(':')[1])) < 150;
    }

    return true;
  } catch (e) {
    return true; // Give benefit of doubt on RPC errors
  }
}

function calculatePoints(queryTimeMs) {
  if (queryTimeMs < 200) return 15;
  if (queryTimeMs < 500) return 12;
  if (queryTimeMs < 1000) return 10;
  if (queryTimeMs < 2000) return 7;
  return 5;
}

function getNextSunday() {
  const now = new Date();
  const day = now.getDay();
  const daysUntilSunday = day === 0 ? 7 : 7 - day;
  const nextSunday = new Date(now);
  nextSunday.setDate(now.getDate() + daysUntilSunday);
  nextSunday.setHours(0, 0, 0, 0);
  return nextSunday.toISOString();
}

function getUptimeHours(registeredAt, lastSeen) {
  const start = new Date(registeredAt);
  const end = new Date(lastSeen);
  return ((end - start) / 3600000).toFixed(1);
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`SolGrid API running on port ${PORT}`));