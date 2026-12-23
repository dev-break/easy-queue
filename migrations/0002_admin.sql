-- Настройки платформы, заданные в админке. Важнее значений из wrangler.jsonc.
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Ключи доступа в админку. Хранится только хэш; business_id = NULL: вся платформа.
CREATE TABLE admin_keys (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  label        TEXT NOT NULL,
  key_hash     TEXT NOT NULL UNIQUE,
  business_id  TEXT REFERENCES businesses(id),
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at   INTEGER
);

-- key_hash связывает сеанс с ключом: отзыв или смена ключа сразу закрывает вход.
CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,
  key_hash   TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Счётчики без привязки к клиенту: msg_model, msg_fallback, operator, intent:<тема>.
CREATE TABLE daily_stats (
  business_id TEXT NOT NULL,
  day         TEXT NOT NULL,
  metric      TEXT NOT NULL,
  value       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, day, metric)
);

-- Миллионные доли доллара, по данным поставщика модели.
ALTER TABLE llm_usage ADD COLUMN cost_micro INTEGER NOT NULL DEFAULT 0;

CREATE INDEX bookings_by_created ON bookings (business_id, created_at);
CREATE INDEX bookings_by_start ON bookings (business_id, start_at);

-- Процедура записи и тексты организации, см. src/domain/config.ts.
ALTER TABLE businesses ADD COLUMN config TEXT NOT NULL DEFAULT '{}';
-- Ответы клиента на вопросы организации: [{"question": "...", "answer": "..."}].
ALTER TABLE bookings ADD COLUMN answers TEXT;

-- Токены ботов и API-ключи, зашифрованные ключом ENCRYPTION_KEY из секретов воркера.
-- scope: 'platform' или id организации. hint: последние символы, чтобы отличать ключи друг от друга.
CREATE TABLE secrets (
  scope      TEXT NOT NULL,
  name       TEXT NOT NULL CHECK (name IN ('llm_api_key', 'bot_token', 'webhook_secret')),
  ciphertext TEXT NOT NULL,
  hint       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (scope, name)
);

-- Один бот не может обслуживать две организации.
ALTER TABLE businesses ADD COLUMN bot_id INTEGER;
ALTER TABLE businesses ADD COLUMN bot_username TEXT;
CREATE UNIQUE INDEX businesses_by_bot ON businesses (bot_id) WHERE bot_id IS NOT NULL;
-- Одноразовый код, которым подключают группу операторов.
ALTER TABLE businesses ADD COLUMN operator_code TEXT;
ALTER TABLE businesses ADD COLUMN operator_code_until INTEGER NOT NULL DEFAULT 0;
-- Своя модель организации; действует только вместе с её собственным ключом.
ALTER TABLE businesses ADD COLUMN llm_model TEXT;
-- Расходы на ключе самой организации, отдельно от расходов платформы.
ALTER TABLE llm_usage ADD COLUMN own_cost_micro INTEGER NOT NULL DEFAULT 0;
