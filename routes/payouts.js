const express = require('express');
const router  = express.Router();
const db      = require('../db');

// GET /api/payouts — full payout history for explorer
router.get('/', async (req, res) => {
  try {
    const limit  = Math.min(parseInt(req.query.limit) || 50, 200);
    const wallet = req.query.wallet; // optional filter

    let query = db
      .from('payouts')
      .select('id, wallet, sol_amount, points_snapshot, tx_hash, week_number, paid_at, status')
      .order('paid_at', { ascending: false })
      .limit(limit);

    if (wallet) query = query.eq('wallet', wallet);

    const { data, error } = await query;
    if (error) throw error;

    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/payouts/wallet/:wallet — payouts for a specific wallet
router.get('/wallet/:wallet', async (req, res) => {
  try {
    const { data, error } = await db
      .from('payouts')
      .select('*')
      .eq('wallet', req.params.wallet)
      .order('paid_at', { ascending: false });

    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/payouts/snapshot — called by admin/cron every Sunday
// Calculates each wallet's share and creates payout records
router.post('/snapshot', async (req, res) => {
  try {
    // Require admin key
    const adminKey = req.headers['x-admin-key'];
    if (adminKey !== process.env.ADMIN_KEY) {
      return res.status(401).json({ error: 'unauthorized' });
    }

    const weeklyPool = parseFloat(process.env.WEEKLY_SOL_POOL || '0');
    if (!weeklyPool) return res.status(400).json({ error: 'WEEKLY_SOL_POOL not set' });

    // Get all nodes with points > 0
    const { data: nodes, error } = await db
      .from('nodes')
      .select('id, wallet, points, tier')
      .gt('points', 0);

    if (error) throw error;
    if (!nodes || nodes.length === 0) return res.json({ message: 'no nodes to pay', payouts: [] });

    const totalPoints = nodes.reduce((s, n) => s + n.points, 0);
    const weekNum     = getWeekNumber();

    const payouts = nodes.map(node => {
      const share     = node.points / totalPoints;
      const solAmount = parseFloat((weeklyPool * share).toFixed(6));
      return {
        id:               require('crypto').randomUUID(),
        wallet:           node.wallet,
        node_id:          node.id,
        sol_amount:       solAmount,
        points_snapshot:  node.points,
        week_number:      weekNum,
        status:           'pending', // updated to 'paid' once tx confirmed
        tx_hash:          null,
        paid_at:          new Date().toISOString()
      };
    });

    // Insert payout records
    const { error: insErr } = await db.from('payouts').insert(payouts);
    if (insErr) throw insErr;

    // Reset all node points to 0 for new week
    await db.from('nodes').update({ points: 0 }).gt('points', 0);

    res.json({
      message:     `snapshot created for week ${weekNum}`,
      totalPool:   weeklyPool,
      totalPoints,
      payoutCount: payouts.length,
      payouts:     payouts.map(p => ({ wallet: p.wallet, sol: p.sol_amount }))
    });

  } catch (err) {
    console.error('snapshot error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/payouts/confirm — called once tx is confirmed on-chain
router.post('/confirm', async (req, res) => {
  try {
    const adminKey = req.headers['x-admin-key'];
    if (adminKey !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'unauthorized' });

    const { payoutId, txHash } = req.body;
    if (!payoutId || !txHash) return res.status(400).json({ error: 'payoutId and txHash required' });

    const { error } = await db.from('payouts').update({
      tx_hash: txHash,
      status:  'paid'
    }).eq('id', payoutId);

    if (error) throw error;
    res.json({ message: 'payout confirmed', txHash });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function getWeekNumber() {
  const now    = new Date();
  const start  = new Date(now.getFullYear(), 0, 1);
  const week   = Math.ceil(((now - start) / 86400000 + start.getDay() + 1) / 7);
  return `${now.getFullYear()}-W${String(week).padStart(2, '0')}`;
}

module.exports = router;
