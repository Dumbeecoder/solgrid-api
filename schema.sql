-- ═══════════════════════════════════════════════════════════
-- SolGrid v2 — Complete Supabase Schema
-- Run this in Supabase SQL Editor (Dashboard → SQL Editor → New query)
-- ═══════════════════════════════════════════════════════════

-- ── nodes ────────────────────────────────────────────────────────────────────
create table if not exists nodes (
  id              uuid primary key default gen_random_uuid(),
  wallet          text not null,
  node_type       text not null default 'sol-full',
  status          text not null default 'online',   -- online | offline
  tier            text not null default 'starter',  -- starter | pro | validator
  points          integer not null default 0,
  uptime_pct      numeric(5,2) not null default 100,
  pass_rate       numeric(5,2) not null default 100,
  total_checks    integer not null default 0,
  passed_checks   integer not null default 0,
  referrer_wallet text,                              -- who referred this node owner
  registered_at   timestamptz not null default now(),
  last_seen       timestamptz not null default now()
);

create index if not exists nodes_wallet_idx    on nodes(wallet);
create index if not exists nodes_status_idx    on nodes(status);
create index if not exists nodes_points_idx    on nodes(points desc);
create index if not exists nodes_referrer_idx  on nodes(referrer_wallet);

-- ── challenges ────────────────────────────────────────────────────────────────
create table if not exists challenges (
  id          uuid primary key default gen_random_uuid(),
  node_id     uuid not null references nodes(id) on delete cascade,
  type        text not null,           -- slot-hash | block-hash | current-slot
  slot        bigint default 0,
  expires_at  bigint not null,         -- unix timestamp
  answered    boolean not null default false,
  answer      text,
  passed      boolean,
  answered_at timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists challenges_node_idx on challenges(node_id);
create index if not exists challenges_time_idx on challenges(created_at desc);

-- ── payouts ───────────────────────────────────────────────────────────────────
create table if not exists payouts (
  id               uuid primary key default gen_random_uuid(),
  wallet           text not null,
  node_id          uuid references nodes(id),
  sol_amount       numeric(18,9) not null,
  points_snapshot  integer not null,
  week_number      text not null,       -- e.g. "2026-W27"
  status           text not null default 'pending',  -- pending | paid | failed
  tx_hash          text,               -- Solana tx signature once confirmed
  paid_at          timestamptz not null default now()
);

create index if not exists payouts_wallet_idx  on payouts(wallet);
create index if not exists payouts_week_idx    on payouts(week_number);
create index if not exists payouts_status_idx  on payouts(status);

-- ── referral_earnings ─────────────────────────────────────────────────────────
-- Each row = one referral bonus credit event
create table if not exists referral_earnings (
  id               uuid primary key default gen_random_uuid(),
  referrer_wallet  text not null,
  referred_node_id uuid references nodes(id),
  sol_earned       numeric(18,9) not null default 0,
  points_earned    integer not null default 0,
  earned_at        timestamptz not null default now()
);

create index if not exists ref_earn_wallet_idx on referral_earnings(referrer_wallet);

-- ── snapshots ─────────────────────────────────────────────────────────────────
-- Weekly snapshots for analytics / history
create table if not exists snapshots (
  id           uuid primary key default gen_random_uuid(),
  week_number  text not null unique,
  total_nodes  integer not null,
  total_points integer not null,
  sol_pool     numeric(18,9) not null,
  avg_pass_rate numeric(5,2),
  snapshot_at  timestamptz not null default now()
);

-- ═══════════════════════════════════════════════════════════
-- Row Level Security — API uses service key so RLS not needed
-- but enable it to be safe, with a policy that allows service role full access
-- ═══════════════════════════════════════════════════════════
alter table nodes              enable row level security;
alter table challenges         enable row level security;
alter table payouts            enable row level security;
alter table referral_earnings  enable row level security;
alter table snapshots          enable row level security;

-- Service role bypass (your backend uses SUPABASE_SERVICE_KEY which bypasses RLS automatically)
-- Public read on nodes and payouts for the explorer frontend
create policy "public read nodes"    on nodes    for select using (true);
create policy "public read payouts"  on payouts  for select using (true);

-- ═══════════════════════════════════════════════════════════
-- Done. Tables created:
--   nodes             — every registered prover node
--   challenges        — every challenge issued
--   payouts           — every weekly SOL distribution
--   referral_earnings — every referral bonus event  
--   snapshots         — weekly aggregate history
-- ═══════════════════════════════════════════════════════════
