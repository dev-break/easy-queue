-- Время хранится в секундах Unix (UTC). Каждая таблица с данными предприятия содержит business_id,
-- а составные внешние ключи не дают связать записи разных предприятий.

CREATE TABLE businesses (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  timezone         TEXT NOT NULL DEFAULT 'Asia/Almaty',
  default_locale   TEXT NOT NULL DEFAULT 'ru' CHECK (default_locale IN ('ru', 'kk', 'uz', 'en')),
  address          TEXT,
  phone            TEXT,
  operator_chat_id INTEGER,
  slot_step_min    INTEGER NOT NULL DEFAULT 30 CHECK (slot_step_min BETWEEN 5 AND 240),
  min_lead_min     INTEGER NOT NULL DEFAULT 30 CHECK (min_lead_min >= 0),
  horizon_days     INTEGER NOT NULL DEFAULT 14 CHECK (horizon_days BETWEEN 1 AND 60),
  max_active       INTEGER NOT NULL DEFAULT 5 CHECK (max_active > 0),
  active           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE staff (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  name        TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  UNIQUE (business_id, id)
);

CREATE TABLE services (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id  TEXT NOT NULL REFERENCES businesses(id),
  name_ru      TEXT NOT NULL,
  name_kk      TEXT,
  name_uz      TEXT,
  name_en      TEXT,
  duration_min INTEGER NOT NULL CHECK (duration_min > 0),
  price        INTEGER NOT NULL CHECK (price >= 0),
  currency     TEXT NOT NULL DEFAULT 'KZT',
  active       INTEGER NOT NULL DEFAULT 1,
  UNIQUE (business_id, id)
);

CREATE TABLE staff_services (
  business_id TEXT NOT NULL,
  staff_id    INTEGER NOT NULL,
  service_id  INTEGER NOT NULL,
  PRIMARY KEY (business_id, staff_id, service_id),
  FOREIGN KEY (business_id, staff_id) REFERENCES staff(business_id, id),
  FOREIGN KEY (business_id, service_id) REFERENCES services(business_id, id)
);

-- Минуты от полуночи по местному времени. Перерыв задаётся двумя строками на один день.
CREATE TABLE working_hours (
  business_id TEXT NOT NULL,
  staff_id    INTEGER NOT NULL,
  weekday     INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- 1 = понедельник
  start_min   INTEGER NOT NULL CHECK (start_min >= 0),
  end_min     INTEGER NOT NULL CHECK (end_min <= 1440),
  CHECK (end_min > start_min),
  PRIMARY KEY (business_id, staff_id, weekday, start_min),
  FOREIGN KEY (business_id, staff_id) REFERENCES staff(business_id, id)
);

CREATE TABLE time_off (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL,
  staff_id    INTEGER NOT NULL,
  start_at    INTEGER NOT NULL,
  end_at      INTEGER NOT NULL,
  CHECK (end_at > start_at),
  FOREIGN KEY (business_id, staff_id) REFERENCES staff(business_id, id)
);
CREATE INDEX time_off_by_staff ON time_off (business_id, staff_id, start_at);

CREATE TABLE clients (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id      TEXT NOT NULL REFERENCES businesses(id),
  telegram_user_id INTEGER NOT NULL,
  name             TEXT,
  locale           TEXT CHECK (locale IN ('ru', 'kk', 'uz', 'en')),
  created_at       INTEGER NOT NULL,
  UNIQUE (business_id, telegram_user_id),
  UNIQUE (business_id, id)
);

CREATE TABLE bookings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL,
  client_id   INTEGER NOT NULL,
  service_id  INTEGER NOT NULL,
  staff_id    INTEGER NOT NULL,
  start_at    INTEGER NOT NULL,
  end_at      INTEGER NOT NULL,
  price       INTEGER NOT NULL,
  currency    TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  CHECK (end_at > start_at),
  FOREIGN KEY (business_id, client_id) REFERENCES clients(business_id, id),
  FOREIGN KEY (business_id, service_id) REFERENCES services(business_id, id),
  FOREIGN KEY (business_id, staff_id) REFERENCES staff(business_id, id)
);
CREATE INDEX bookings_by_staff ON bookings (business_id, staff_id, start_at) WHERE status = 'confirmed';
CREATE INDEX bookings_by_client ON bookings (business_id, client_id, start_at);

-- Главная защита от двойного бронирования. Триггер выполняется внутри той же операции записи,
-- поэтому защищает от гонок и от любых других программ, которые пишут в эту таблицу.
CREATE TRIGGER bookings_guard_insert BEFORE INSERT ON bookings
WHEN NEW.status = 'confirmed'
BEGIN
  SELECT RAISE(ABORT, 'slot_taken') WHERE EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.business_id = NEW.business_id AND b.staff_id = NEW.staff_id AND b.status = 'confirmed'
      AND b.start_at < NEW.end_at AND b.end_at > NEW.start_at
  );
  SELECT RAISE(ABORT, 'slot_taken') WHERE EXISTS (
    SELECT 1 FROM time_off t
    WHERE t.business_id = NEW.business_id AND t.staff_id = NEW.staff_id
      AND t.start_at < NEW.end_at AND t.end_at > NEW.start_at
  );
  SELECT RAISE(ABORT, 'client_overlap') WHERE EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.business_id = NEW.business_id AND b.client_id = NEW.client_id AND b.status = 'confirmed'
      AND b.start_at < NEW.end_at AND b.end_at > NEW.start_at
  );
END;

CREATE TRIGGER bookings_guard_update BEFORE UPDATE OF start_at, end_at, staff_id, client_id, status ON bookings
WHEN NEW.status = 'confirmed'
BEGIN
  SELECT RAISE(ABORT, 'slot_taken') WHERE EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.business_id = NEW.business_id AND b.staff_id = NEW.staff_id AND b.status = 'confirmed'
      AND b.id <> NEW.id AND b.start_at < NEW.end_at AND b.end_at > NEW.start_at
  );
  SELECT RAISE(ABORT, 'slot_taken') WHERE EXISTS (
    SELECT 1 FROM time_off t
    WHERE t.business_id = NEW.business_id AND t.staff_id = NEW.staff_id
      AND t.start_at < NEW.end_at AND t.end_at > NEW.start_at
  );
  SELECT RAISE(ABORT, 'client_overlap') WHERE EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.business_id = NEW.business_id AND b.client_id = NEW.client_id AND b.status = 'confirmed'
      AND b.id <> NEW.id AND b.start_at < NEW.end_at AND b.end_at > NEW.start_at
  );
END;

-- Состояние диалога. KV не подходит: он не гарантирует чтение только что записанного значения.
CREATE TABLE conversations (
  business_id    TEXT NOT NULL,
  client_id      INTEGER NOT NULL,
  draft          TEXT,
  unclear_count  INTEGER NOT NULL DEFAULT 0,
  operator_until INTEGER NOT NULL DEFAULT 0,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (business_id, client_id),
  FOREIGN KEY (business_id, client_id) REFERENCES clients(business_id, id)
);

-- Одноразовые подтверждения. Без строки в этой таблице расписание не меняется.
CREATE TABLE pending_actions (
  id          TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  client_id   INTEGER NOT NULL,
  payload     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER,
  FOREIGN KEY (business_id, client_id) REFERENCES clients(business_id, id)
);
CREATE INDEX pending_by_client ON pending_actions (business_id, client_id, created_at);

-- Сообщение в чате оператора -> клиент, которому переслать ответ.
CREATE TABLE operator_messages (
  business_id TEXT NOT NULL,
  message_id  INTEGER NOT NULL,
  client_id   INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (business_id, message_id),
  FOREIGN KEY (business_id, client_id) REFERENCES clients(business_id, id)
);

-- Telegram может доставить одно обновление повторно.
CREATE TABLE processed_updates (
  business_id TEXT NOT NULL,
  update_id   INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (business_id, update_id)
);

-- Счётчики для лимитов и оценки затрат. client_id = 0: итог по предприятию.
CREATE TABLE llm_usage (
  business_id   TEXT NOT NULL,
  client_id     INTEGER NOT NULL,
  day           TEXT NOT NULL,
  calls         INTEGER NOT NULL DEFAULT 0,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, client_id, day)
);

-- Обезличенный журнал: без текста сообщений, имён и идентификаторов клиентов.
CREATE TABLE error_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT,
  code        TEXT NOT NULL,
  detail      TEXT,
  created_at  INTEGER NOT NULL
);
