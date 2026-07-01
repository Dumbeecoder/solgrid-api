# SolGrid Backend API v2

Node.js + Express + Supabase backend for the SolGrid DePIN network.

## What's new in v2

| Feature | Endpoint |
|---|---|
| Daily earnings / sparkline data | `GET /api/stats` |
| Node health badges (uptime, pass rate) | `GET /api/nodes` |
| Payout history (on-chain tx log) | `GET /api/payouts` |
| Weekly snapshot (Sunday cron) | `POST /api/payouts/snapshot` |
| Confirm on-chain tx | `POST /api/payouts/confirm` |
| Referral stats | `GET /api/referral/:wallet` |
| Tier multipliers (1.5× Pro, 2× Validator) | applied in `POST /api/nodes/proof` |

## All endpoints

```
GET  /api/health                    — health check
GET  /api/stats                     — dashboard stats + sparkline
GET  /api/nodes                     — all nodes (explorer)
GET  /api/nodes/:nodeId             — single node health
POST /api/nodes/register            — prover registration
GET  /api/nodes/:nodeId/challenge   — get challenge
POST /api/nodes/proof               — submit proof

GET  /api/payouts                   — all payout history
GET  /api/payouts/wallet/:wallet    — payouts for one wallet
POST /api/payouts/snapshot          — admin: create weekly snapshot
POST /api/payouts/confirm           — admin: mark tx paid

GET  /api/referral/:wallet          — referral stats
POST /api/referral/track            — track referral click
GET  /api/referral/leaderboard      — top referrers
```

## Deploy to Railway (5 minutes)

### Step 1 — Supabase schema
1. Go to supabase.com → your project → SQL Editor
2. Click "New query"
3. Paste the contents of `schema.sql`
4. Click Run

### Step 2 — Push to GitHub
```bash
git init
git add .
git commit -m "SolGrid backend v2"
git remote add origin https://github.com/Dumbeecoder/solgrid-backend.git
git push -u origin main
```

### Step 3 — Deploy on Railway
1. Go to railway.app → New project → Deploy from GitHub
2. Select `solgrid-backend` repo
3. Railway auto-detects Node.js and runs `npm start`

### Step 4 — Set environment variables on Railway
Go to your Railway service → Variables tab → add:
```
SUPABASE_URL        = https://YOUR_PROJECT_ID.supabase.co
SUPABASE_SERVICE_KEY = your_service_role_key
WEEKLY_SOL_POOL     = 10
ADMIN_KEY           = your_random_secret
PORT                = 3000
```

### Step 5 — Update frontend
In `index.html`, the API URL is already set to:
`https://solgrid-api-production.up.railway.app/api`

If Railway gives you a different URL, update it there.

## Weekly payout flow (every Sunday)

1. Call the snapshot endpoint to calculate shares and create payout records:
```bash
curl -X POST https://your-api.railway.app/api/payouts/snapshot \
  -H "x-admin-key: YOUR_ADMIN_KEY"
```

2. Send SOL to each wallet (manually or via Anchor program)

3. Confirm each tx:
```bash
curl -X POST https://your-api.railway.app/api/payouts/confirm \
  -H "x-admin-key: YOUR_ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"payoutId":"uuid-here","txHash":"solana-tx-sig-here"}'
```

The payout history page on the frontend will show all paid transactions with Solana explorer links automatically.
