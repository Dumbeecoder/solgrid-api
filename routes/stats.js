const express = require('express');
const router  = express.Router();
const db      = require('../db');

// GET /api/stats
// Returns everything the dashboard needs: node count, points, pass rate,
// daily earnings estimate, weekly pool, and 7-day sparkline data
router.get('/', async (req, res) => {
  try {
    const { data: nodes, error } = await db
      .from('nodes')
      .select('status, points, pass_rate, last_seen, tier');

    if (error) throw error;

    const cutoff     = Date.now() - 10 * 60 * 1000; // 10 min = offline
    const allNodes   = nodes || [];
    const active     = allNodes.filter(n => new Date(n.last_seen).getTime() > cutoff);
    const totalPts   = allNodes.reduce((s, n) => s + (n.points || 0), 0);
    const avgPass    = active.length
      ? Math.round(active.reduce((s, n) => s + (n.pass_rate || 0), 0) / active.length)
      : 0;

    // Tier breakdown
    const tierCounts = allNodes.reduce((acc, n) => {
      acc[n.tier || 'starter'] = (acc[n.tier || 'starter'] || 0) + 1;
      return acc;
    }, {});

    // Weekly pool — pulled from env or default placeholder
    const weeklyPool = parseFloat(process.env.WEEKLY_SOL_POOL || '0') || null;

    // Daily earnings estimate: pool / 7 days
    const todayEst    = weeklyPool ? (weeklyPool / 7).toFixed(3) : null;
    const perNodeToday = (weeklyPool && active.length)
      ? (weeklyPool / 7 / active.length).toFixed(4)
      : null;

    // Day of week for weekly accrual
    const dow        = new Date().getDay(); // 0 = Sun
    const daysIn     = dow === 0 ? 7 : dow;
    const weekAccrued = weeklyPool ? (weeklyPool * daysIn / 7).toFixed(3) : null;

    // Sparkline: points earned per day this week
    // Query challenges table for daily passed counts
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: sparks } = await db
      .from('challenges')
      .select('answered_at, passed')
      .eq('passed', true)
      .gte('answered_at', weekAgo);

    const sparkline = buildSparkline(sparks || []);

    res.json({
      activeNodes:   active.length,
      totalNodes:    allNodes.length,
      totalPoints:   totalPts,
      passRate:      avgPass,
      weeklyPool,
      todayEst,
      perNodeToday,
      weekAccrued,
      tierCounts,
      sparkline
    });

  } catch (err) {
    console.error('stats error:', err);
    res.status(500).json({ error: err.message });
  }
});

function buildSparkline(challenges) {
  const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const counts = {};
  challenges.forEach(c => {
    if (!c.answered_at) return;
    const d = new Date(c.answered_at).getDay();
    counts[d] = (counts[d] || 0) + 1;
  });
  return days.map((label, i) => ({ day: label, count: counts[i] || 0 }));
}

module.exports = router;
