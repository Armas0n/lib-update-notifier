CREATE TABLE IF NOT EXISTS subscriptions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL,
  source TEXT NOT NULL,
  lib_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  level TEXT NOT NULL,
  last_notified_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, source, lib_id)
);

-- One calendar schedule per Telegram user. Existing deployments keep their last completed day.
CREATE TABLE IF NOT EXISTS digest_state (
  user_id BIGINT PRIMARY KEY,
  last_digest_day TEXT NOT NULL
);

-- The bot connects as the table owner. Data API roles have no row policies.
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE digest_state ENABLE ROW LEVEL SECURITY;

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ;
ALTER TABLE digest_state ALTER COLUMN last_digest_day DROP NOT NULL;
ALTER TABLE digest_state ADD COLUMN IF NOT EXISTS frequency TEXT NOT NULL DEFAULT 'daily';
ALTER TABLE digest_state ADD COLUMN IF NOT EXISTS local_time TEXT NOT NULL DEFAULT '12:00';
ALTER TABLE digest_state ADD COLUMN IF NOT EXISTS next_day TEXT;

CREATE TABLE IF NOT EXISTS digest_views (
  id UUID PRIMARY KEY,
  user_id BIGINT NOT NULL,
  libraries JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE digest_views ENABLE ROW LEVEL SECURITY;

ALTER TABLE digest_state ADD COLUMN IF NOT EXISTS retry_at TIMESTAMPTZ;
ALTER TABLE digest_state ADD COLUMN IF NOT EXISTS retry_attempt INTEGER NOT NULL DEFAULT 0;
ALTER TABLE digest_state ADD COLUMN IF NOT EXISTS wake_cron TEXT;
ALTER TABLE digest_state ADD COLUMN IF NOT EXISTS armed_for TIMESTAMPTZ;

-- Notifications arrive only after commit. The listener always rereads durable state.
CREATE OR REPLACE FUNCTION notify_digest_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('lib_update_schedule', '');
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER digest_membership_changed AFTER INSERT OR DELETE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION notify_digest_schedule();
CREATE OR REPLACE TRIGGER digest_date_added AFTER INSERT ON digest_state
  FOR EACH ROW EXECUTE FUNCTION notify_digest_schedule();
CREATE OR REPLACE TRIGGER digest_date_changed AFTER UPDATE ON digest_state
  FOR EACH ROW WHEN ((OLD.next_day, OLD.frequency, OLD.local_time, OLD.retry_at)
    IS DISTINCT FROM (NEW.next_day, NEW.frequency, NEW.local_time, NEW.retry_at))
  EXECUTE FUNCTION notify_digest_schedule();
