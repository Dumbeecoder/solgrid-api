const express = require('express');
const router = express.Router();
const supabase = require('../db');

router.get('/', async (req, res) => {
  try {
    const { data: nodes } = await supabase.from('nodes').select('points, total_challenges, passed_challenges, status, registered_at');
    const activeNodes = nodes ? nodes.filter(n => n.status === 'synced').length : 0;
    const totalPoints = nodes ? nodes.reduce((s, n) => s + (n.points || 0), 0) : 0;
    const totalChallenges = nodes ? nodes.reduce((s, n) => s + (n.total_challenges || 0), 0) : 0;
    const totalPassed = nodes ? nodes.reduce((s, n) => s + (n.passed_challenges || 0), 0) : 0;
    const passRate = totalChallenges > 0 ? ((totalPassed / totalChallenges) * 100).toFixed(1) : null;
    const sparkline = getLast7Days(nodes || []);
    res.json({ activeNodes, totalNodes: nodes ? nodes.length : 0, totalPoints, passRate, weeklyPool: parseFloat(process.env.WEEK1_POOL_SOL || 5), protocolFeePct: parseFloat(process.env.PROTOCOL_FEE_PCT || 10), nextSnapshot: getNextSunday(), sparkline });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

function getNextSunday() {
  const now = new Date();
  const daysUntil = now.getDay() === 0 ? 7 : 7 - now.getDay();
  const next = new Date(now);
  next.setDate(now.getDate() + daysUntil);
  next.setHours(0, 0, 0, 0);
  return next.toISOString();
}

function getLast7Days(nodes) {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push({ label: d.toLocaleDateString('en', { weekday: 'short' }), count: nodes.filter(n => new Date(n.registered_at).toDateString() === d.toDateString()).length });
  }
  return days;
}

module.exports = router;
