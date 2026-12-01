-- 記帳君資料表。標準 Postgres（13 以上），不使用任何供應商專屬功能。
-- 可重複執行：全部用 if not exists。

create table if not exists ledgers (
  id            text primary key,              -- LINE groupId
  default_split text check (default_split in ('half', 'ask', 'own')),  -- 沒講分法時：half 一律對半、ask 每次問、own 算付款人自己的；null 表示還沒選，當作 ask
  created_at    timestamptz not null default now()
);

-- 已經建好的資料庫：default_split 多了 'own' 這個選項（2026-12-02）。可以重複執行。
alter table ledgers drop constraint if exists ledgers_default_split_check;
alter table ledgers add constraint ledgers_default_split_check check (default_split in ('half', 'ask', 'own'));


create table if not exists members (
  ledger_id     text not null references ledgers(id),
  line_user_id  text not null,
  display_name  text not null,
  joined_at     timestamptz not null default now(),
  primary key (ledger_id, line_user_id)
);

create table if not exists entries (
  id            uuid primary key default gen_random_uuid(),
  ledger_id     text not null references ledgers(id),
  kind          text not null check (kind in ('expense', 'repayment')),
  status        text not null default 'confirmed'
                check (status in ('pending', 'confirmed', 'deleted')),
  awaiting_custom_split boolean not null default false,
  payer_id      text not null,
  amount        integer not null check (amount > 0),   -- 新台幣整數元
  item          text,
  category      text,
  shares        jsonb,                -- {"<line_user_id>": 240, ...}；pending 時為 null
  occurred_on   date not null,
  raw_text      text not null,        -- 使用者原始訊息
  created_by    text not null,        -- 傳訊息的人，可能不是付款人
  created_at    timestamptz not null default now(),
  foreign key (ledger_id, payer_id) references members (ledger_id, line_user_id)
);

create index if not exists entries_ledger_idx on entries (ledger_id, status, created_at desc);

create table if not exists webhook_events (
  id           text primary key,      -- LINE webhookEventId
  received_at  timestamptz not null default now()
);
