const express = require('express');
const router = express.Router();
const supabase = require('../db');

router.get('/', async (req, res) => {
  try {
    const { data: payouts, error } = await supabase.from('payouts').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    res.json(payouts || []);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/wallet/:wallet', async (req, res) => {
  try {
    const { data: payouts } = await supabase.from('payouts').select('*').eq('wallet', req.params.wallet).order('created_at', { ascending: false });
    res.json(payouts || []);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/snapshot', async (req, res) => {
  try {
    if (req.headers['x-admin-key'] !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
    const { data: nodes } = await supabase.from('nodes').select('wallet, points').gt('points', 0);
    if (!nodes || nodes.length === 0) return res.json({ message: 'No nodes with points' });
    const totalPoints = nodes.reduce((s, n) => s + n.points, 0);
    const pool = parseFloat(process.env.WEEK1_POOL_SOL || 5);
    const feePct = parseFloat(process.env.PROTOCOL_FEE_PCT || 10) / 100;
    const distributable = pool * (1 - feePct);
    const weekEnd = new Date();
    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - 7);
    await supabase.from('snapshots').insert({ week_start: weekStart.toISOString(), week_end: weekEnd.toISOString(), total_points: totalPoints, total_pool_sol: pool, node_count: nodes.length });
    const payouts = nodes.map(n => ({ wallet: n.wallet, amount_sol: parseFloat(((n.points / totalPoints) * distributable).toFixed(6)), week_start: weekStart.toISOString(), week_end: weekEnd.toISOString(), status: 'pending' }));
    const { data: created, error } = await supabase.from('payouts').insert(payouts).select();
    if (error) throw error;
    res.json({ message: 'Snapshot created', totalNodes: nodes.length, totalPoints, distributableSol: distributable, payouts: created });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/confirm', async (req, res) => {
  try {
    if (req.headers['x-admin-key'] !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
    const { payoutId, txHash } = req.body;
    const { error } = await supabase.from('payouts').update({ tx_hash: txHash, status: 'paid' }).eq('id', payoutId);
    if (error) throw error;
    res.json({ message: 'Payout confirmed' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
