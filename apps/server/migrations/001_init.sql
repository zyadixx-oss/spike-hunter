-- SPIKE HUNTER schema

CREATE TABLE settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Every configuration that ever produced a signal is kept, so old results stay attributable.
CREATE TABLE strategy_versions (
  hash       text PRIMARY KEY,
  mode       text NOT NULL,
  config     jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE signals (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol            text NOT NULL,
  name              text NOT NULL,
  kind              text NOT NULL CHECK (kind IN ('BOOM', 'CRASH')),
  side              text NOT NULL CHECK (side IN ('BUY', 'SELL')),
  decimals          int  NOT NULL,
  entry_tf          text NOT NULL,
  bar_time          bigint NOT NULL,
  issued_at         bigint NOT NULL,
  score             numeric(5, 1) NOT NULL,
  level             text NOT NULL,
  htf_bias          double precision NOT NULL,
  plan              jsonb NOT NULL,
  rules             jsonb NOT NULL,
  components        jsonb NOT NULL,
  exit_on_structure boolean NOT NULL,
  mode              text NOT NULL,
  strategy_hash     text NOT NULL REFERENCES strategy_versions (hash),
  created_at        timestamptz NOT NULL DEFAULT now(),
  -- lifecycle (mutable only while OPEN)
  status            text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  fill              double precision NOT NULL,
  stop              double precision NOT NULL,
  tp_hit            int NOT NULL DEFAULT 0,
  remaining         double precision NOT NULL DEFAULT 1,
  realized_r        double precision NOT NULL DEFAULT 0,
  mfe               double precision NOT NULL DEFAULT 0,
  mae               double precision NOT NULL DEFAULT 0,
  last_epoch        bigint NOT NULL,
  closed_at         bigint,
  exit_price        double precision,
  close_reason      text,
  UNIQUE (symbol, entry_tf, bar_time),
  CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL AND close_reason IS NOT NULL AND exit_price IS NOT NULL))
);
CREATE INDEX signals_issued_idx ON signals (issued_at DESC);
CREATE INDEX signals_status_idx ON signals (status);
CREATE UNIQUE INDEX signals_one_open_per_symbol ON signals (symbol) WHERE status = 'OPEN';

CREATE TABLE signal_events (
  id         bigserial PRIMARY KEY,
  signal_id  uuid NOT NULL REFERENCES signals (id),
  type       text NOT NULL,
  at         bigint NOT NULL,
  price      double precision NOT NULL,
  r          double precision NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX signal_events_signal_idx ON signal_events (signal_id, id);

-- Results cannot be rewritten after the fact, not even by the application itself.
CREATE FUNCTION signals_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'signals are append-only: % is not allowed', TG_OP;
  END IF;
  IF OLD.status = 'CLOSED' THEN
    RAISE EXCEPTION 'signal % is closed and can no longer be modified', OLD.id;
  END IF;
  IF (NEW.id, NEW.symbol, NEW.name, NEW.kind, NEW.side, NEW.decimals, NEW.entry_tf, NEW.bar_time, NEW.issued_at, NEW.score, NEW.level,
      NEW.htf_bias, NEW.plan, NEW.rules, NEW.components, NEW.exit_on_structure, NEW.mode, NEW.strategy_hash, NEW.created_at, NEW.fill)
     IS DISTINCT FROM
     (OLD.id, OLD.symbol, OLD.name, OLD.kind, OLD.side, OLD.decimals, OLD.entry_tf, OLD.bar_time, OLD.issued_at, OLD.score, OLD.level,
      OLD.htf_bias, OLD.plan, OLD.rules, OLD.components, OLD.exit_on_structure, OLD.mode, OLD.strategy_hash, OLD.created_at, OLD.fill)
  THEN
    RAISE EXCEPTION 'the recommendation of signal % is immutable', OLD.id;
  END IF;
  IF NEW.tp_hit < OLD.tp_hit OR NEW.last_epoch < OLD.last_epoch OR NEW.remaining > OLD.remaining THEN
    RAISE EXCEPTION 'signal % cannot move backwards', OLD.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER signals_guard_row BEFORE UPDATE OR DELETE ON signals FOR EACH ROW EXECUTE FUNCTION signals_guard();
CREATE TRIGGER signals_guard_truncate BEFORE TRUNCATE ON signals FOR EACH STATEMENT EXECUTE FUNCTION signals_guard();

CREATE FUNCTION append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END $$;
CREATE TRIGGER signal_events_append_only BEFORE UPDATE OR DELETE ON signal_events FOR EACH ROW EXECUTE FUNCTION append_only();
CREATE TRIGGER signal_events_no_truncate BEFORE TRUNCATE ON signal_events FOR EACH STATEMENT EXECUTE FUNCTION append_only();
CREATE TRIGGER strategy_versions_append_only BEFORE UPDATE OR DELETE ON strategy_versions FOR EACH ROW EXECUTE FUNCTION append_only();

CREATE TABLE spikes (
  symbol     text NOT NULL,
  epoch      bigint NOT NULL,
  from_price double precision NOT NULL,
  to_price   double precision NOT NULL,
  size       double precision NOT NULL,
  multiple   double precision NOT NULL,
  gap        int,
  PRIMARY KEY (symbol, epoch)
);

CREATE TABLE alerts (
  id        bigserial PRIMARY KEY,
  at        bigint NOT NULL,
  type      text NOT NULL,
  symbol    text,
  name      text,
  signal_id uuid REFERENCES signals (id),
  side      text,
  score     double precision,
  price     double precision,
  decimals  int NOT NULL DEFAULT 3,
  r         double precision,
  telegram  text NOT NULL DEFAULT 'skipped'
);
CREATE INDEX alerts_at_idx ON alerts (id DESC);

-- Cache of real Deriv ticks, one row per fixed time slice, gzip-compressed.
CREATE TABLE tick_chunks (
  symbol      text NOT NULL,
  start_epoch bigint NOT NULL,
  n           int NOT NULL,
  data        bytea NOT NULL,
  PRIMARY KEY (symbol, start_epoch)
);

CREATE TABLE backtests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  bigint NOT NULL,
  finished_at bigint,
  status      text NOT NULL,
  progress    double precision NOT NULL DEFAULT 0,
  error       text,
  name        text NOT NULL,
  decimals    int NOT NULL,
  request     jsonb NOT NULL,
  result      jsonb
);
CREATE INDEX backtests_created_idx ON backtests (created_at DESC);

-- Paper account: virtual money only. A reset starts a new account; the old one is kept.
CREATE TABLE paper_accounts (
  id            serial PRIMARY KEY,
  started_at    bigint NOT NULL,
  start_balance double precision NOT NULL CHECK (start_balance > 0),
  risk_pct      double precision NOT NULL CHECK (risk_pct > 0 AND risk_pct <= 10)
);
CREATE TABLE paper_trades (
  account_id  int NOT NULL REFERENCES paper_accounts (id),
  signal_id   uuid NOT NULL REFERENCES signals (id),
  risk_amount double precision NOT NULL,
  opened_at   bigint NOT NULL,
  closed_at   bigint,
  pnl         double precision,
  PRIMARY KEY (account_id, signal_id)
);
CREATE INDEX paper_trades_signal_idx ON paper_trades (signal_id);
