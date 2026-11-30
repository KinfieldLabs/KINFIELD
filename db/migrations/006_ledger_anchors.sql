-- Ledger anchors on Elysium: once a day the head hash and entry count of each shared
-- account's ledger is posted to the KinfieldAnchor contract. Each row is one ledger's
-- anchor in one transaction. Additive only: nothing reads these until anchoring is
-- configured (ANCHOR_CONTRACT and ANCHOR_PRIVATE_KEY).

create table ledger_anchors (
  id           bigserial primary key,
  account_id   uuid not null references sim_accounts(id) on delete cascade,
  genesis      text not null,          -- sha256("kinfield:" + account id), the contract's key
  head         text not null,          -- ledger hash at the anchored entry
  entries      int not null,           -- ledger entries covered by the anchor
  chain_id     int not null,           -- 99901 Elysium mainnet, 99801 testnet
  contract     text not null,
  tx_hash      text not null,
  block_number bigint not null,
  anchored_at  timestamptz not null default now()
);
create index ledger_anchors_latest on ledger_anchors(account_id, chain_id, contract, id desc);

create table anchor_runs (
  id          bigserial primary key,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  chain_id    int,
  accounts    int,                     -- ledgers anchored in this run
  tx_hash     text,
  error       text
);
