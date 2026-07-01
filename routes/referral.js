const express = require('express');
const router  = express.Router();
const db      = require('../db');

// GET /api/referral/:wallet — get referral stats for a wallet
router.get('/:wallet', async (req, res) => {
  try {
    const { wallet } = req.params;

    // Count referred nodes
    const { data: referred, error } = await db
      .from('nodes')
      .select('id, status, points, last_seen, registered_at')
      .eq('referrer_wallet', wallet);

    if (error) throw error;

    const nodes     = referred || [];
    const cutoff    = Date.now() - 10 * 60 * 1000;
    const active    = nodes.filter(n => new Date(n.last_seen).getTime() > cutoff).length;

    // Total SOL earned via referral (10% of all referred payouts)
    const { data: payouts } = await db
      .from('referral_earnings')
      .select('sol_earned')
      .eq('referrer_wallet', wallet);

    const totalEarned = (payouts || []).reduce((s, p) => s + (p.sol_earned || 0), 0);

    // Referral link
    const refCode = walletToCode(wallet);
    const refLink = `https://solgrid.io/r/${refCode}`;

    res.json({
      wallet,
      refCode,
      refLink,
      totalReferrals:  nodes.length,
      activeNodes:     active,
      totalEarnedSol:  parseFloat(totalEarned.toFixed(6)),
      referred:        nodes.map(n => ({
        nodeId:       n.id,
        status:       n.status,
        registeredAt: n.registered_at
      }))
    });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/referral/track — called when someone clicks a referral link
// Stores the ref code in a cookie/session so it's applied at registration
router.post('/track', async (req, res) => {
  try {
    const { refCode } = req.body;
    if (!refCode) return res.status(400).json({ error: 'refCode required' });

    // Decode wallet from code
    const wallet = codeToWallet(refCode);
    if (!wallet) return res.status(404).json({ error: 'invalid ref code' });

    // Verify referrer exists
    const { data } = await db.from('nodes').select('wallet').eq('wallet', wallet).limit(1);
    if (!data || data.length === 0) return res.status(404).json({ error: 'referrer not found' });

    res.json({ valid: true, referrerWallet: wallet });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/referral/leaderboard — top referrers by nodes referred
router.get('/leaderboard', async (req, res) => {
  try {
    const { data, error } = await db
      .from('nodes')
      .select('referrer_wallet')
      .not('referrer_wallet', 'is', null);

    if (error) throw error;

    // Count per referrer
    const counts = {};
    (data || []).forEach(n => {
      counts[n.referrer_wallet] = (counts[n.referrer_wallet] || 0) + 1;
    });

    const leaderboard = Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([wallet, count], i) => ({
        rank:   i + 1,
        wallet: wallet.slice(0, 8) + '...' + wallet.slice(-4),
        nodes:  count
      }));

    res.json(leaderboard);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── helpers ──────────────────────────────────────────────────────────────────
// Simple wallet → short code (first 8 chars of wallet, URL-safe)
function walletToCode(wallet) {
  return wallet.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12).toUpperCase();
}

function codeToWallet(code) {
  // In prod this would be a DB lookup. For now returns null (node register passes full wallet)
  return null;
}

module.exports = router;
