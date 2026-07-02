const express = require('express');
const router = express.Router();
const supabase = require('../db');

router.get('/:wallet', async (req, res) => {
  try {
    const { wallet } = req.params;
    const { data: earnings } = await supabase.from('referral_earnings').select('*').eq('referrer_wallet', wallet).order('created_at', { ascending: false });
    const totalBonus = earnings ? earnings.reduce((s, e) => s + (e.bonus_points || 0), 0) : 0;
    const code = wallet.slice(0, 8).toUpperCase();
    res.json({ code, link: `https://boisterous-flan-2ca3c2.netlify.app?ref=${code}`, totalReferrals: earnings ? earnings.length : 0, totalBonusPoints: totalBonus, earnings: earnings || [] });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/leaderboard/top', async (req, res) => {
  try {
    const { data } = await supabase.from('referral_earnings').select('referrer_wallet, bonus_points');
    if (!data) return res.json([]);
    const grouped = {};
    data.forEach(e => {
      if (!grouped[e.referrer_wallet]) grouped[e.referrer_wallet] = { wallet: e.referrer_wallet, referrals: 0, bonusPoints: 0 };
      grouped[e.referrer_wallet].referrals++;
      grouped[e.referrer_wallet].bonusPoints += e.bonus_points || 0;
    });
    res.json(Object.values(grouped).sort((a, b) => b.referrals - a.referrals).slice(0, 10));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
