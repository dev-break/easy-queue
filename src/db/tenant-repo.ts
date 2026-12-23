import { type BusinessConfig, parseConfig } from "../domain/config.ts";
import type { Interval } from "../domain/slots.ts";
import { addDays } from "../domain/time.ts";
import type { Locale } from "../nlu/types.ts";

export interface Business {
  id: string;
  name: string;
  timezone: string;
  default_locale: Locale;
  address: string | null;
  phone: string | null;
  operator_chat_id: number | null;
  slot_step_min: number;
  min_lead_min: number;
  horizon_days: number;
  max_active: number;
  config: BusinessConfig;
}

export interface Service {
  id: number;
  name_ru: string;
  name_kk: string | null;
  name_uz: string | null;
  name_en: string | null;
  duration_min: number;
  price: number;
  currency: string;
}

export interface Staff {
  id: number;
  name: string;
}

export interface Client {
  id: number;
  telegram_user_id: number;
  name: string | null;
  locale: Locale | null;
}

export interface Booking {
  id: number;
  service_id: number;
  staff_id: number;
  start_at: number;
  end_at: number;
  price: number;
  currency: string;
  name_ru: string;
  name_kk: string | null;
  name_uz: string | null;
  name_en: string | null;
  staff_name: string;
}

export interface Draft {
  intent: "book" | "reschedule" | "cancel";
  serviceId?: number | null;
  /** undefined: ещё не спрашивали, null: подойдёт любой */
  staffId?: number | null;
  date?: string | null;
  time?: number | null;
  timeFrom?: number | null;
  timeTo?: number | null;
  bookingId?: number | null;
  currentBookingDate?: string | null;
  /** ответы на вопросы организации по id вопроса; null: клиент пропустил вопрос */
  answers?: Record<string, string | null>;
  /** id вопроса, ответа на который ждём следующим сообщением */
  asking?: string | null;
}

export interface Answer {
  question: string;
  answer: string;
}

export interface Conversation {
  draft: Draft | null;
  unclearCount: number;
  operatorUntil: number;
  /** сообщения бота, которые исчезнут при следующем ответе */
  screens: number[];
  /** под полем ввода сейчас видны кнопки бота */
  keyboardShown: boolean;
}

/** Что именно подтверждает клиент. Условия записаны целиком, чтобы заметить их изменение. */
export type PendingAction =
  | { kind: "create"; serviceId: number; staffId: number; startAt: number; endAt: number; price: number; answers: Answer[] }
  | { kind: "reschedule"; bookingId: number; startAt: number }
  | { kind: "cancel"; bookingId: number };

export interface Schedule {
  hours: { staff_id: number; weekday: number; start_min: number; end_min: number }[];
  busy: (Interval & { staff_id: number })[];
}

export type WriteResult = "ok" | "slot_taken" | "client_overlap" | "limit" | "not_found";

const DRAFT_TTL = 30 * 60;
const BOOKING_COLUMNS = `b.id, b.service_id, b.staff_id, b.start_at, b.end_at, b.price, b.currency,
  s.name_ru, s.name_kk, s.name_uz, s.name_en, m.name AS staff_name`;
const BOOKING_JOINS = `JOIN services s ON s.business_id = b.business_id AND s.id = b.service_id
  JOIN staff m ON m.business_id = b.business_id AND m.id = b.staff_id`;

export async function findBusiness(db: D1Database, id: string): Promise<Business | null> {
  const row = await db
    .prepare(
      `SELECT id, name, timezone, default_locale, address, phone, operator_chat_id, slot_step_min,
              min_lead_min, horizon_days, max_active, config
       FROM businesses WHERE id = ? AND active = 1`,
    )
    .bind(id)
    .first<Omit<Business, "config"> & { config: string }>();
  return row && { ...row, config: parseConfig(row.config) };
}

/**
 * Доступ к данным одного предприятия. Идентификатор задаётся при создании и входит в каждый запрос,
 * поэтому код диалога не может обратиться к чужим данным даже с чужим id записи.
 */
export class TenantRepo {
  readonly #db: D1Database;
  readonly #businessId: string;
  constructor(db: D1Database, businessId: string) {
    this.#db = db;
    this.#businessId = businessId;
  }

  /** false, если это обновление Telegram уже обрабатывалось */
  async claimUpdate(updateId: number, now: number): Promise<boolean> {
    const r = await this.#db
      .prepare("INSERT OR IGNORE INTO processed_updates (business_id, update_id, created_at) VALUES (?, ?, ?)")
      .bind(this.#businessId, updateId, now)
      .run();
    return r.meta.changes > 0;
  }

  // --- Справочник ---

  async services(): Promise<Service[]> {
    const r = await this.#db
      .prepare(
        `SELECT id, name_ru, name_kk, name_uz, name_en, duration_min, price, currency
         FROM services WHERE business_id = ? AND active = 1 ORDER BY id`,
      )
      .bind(this.#businessId)
      .all<Service>();
    return r.results;
  }

  async service(id: number): Promise<Service | null> {
    return (await this.services()).find((s) => s.id === id) ?? null;
  }

  async staff(): Promise<Staff[]> {
    const r = await this.#db
      .prepare("SELECT id, name FROM staff WHERE business_id = ? AND active = 1 ORDER BY id")
      .bind(this.#businessId)
      .all<Staff>();
    return r.results;
  }

  async staffForService(serviceId: number): Promise<Staff[]> {
    const r = await this.#db
      .prepare(
        `SELECT m.id, m.name FROM staff m
         JOIN staff_services x ON x.business_id = m.business_id AND x.staff_id = m.id
         WHERE m.business_id = ? AND m.active = 1 AND x.service_id = ? ORDER BY m.id`,
      )
      .bind(this.#businessId, serviceId)
      .all<Staff>();
    return r.results;
  }

  async schedule(staffIds: number[], from: number, to: number, ignoreBookingId = 0): Promise<Schedule> {
    const ids = JSON.stringify(staffIds);
    const [hours, bookings, off] = await this.#db.batch([
      this.#db
        .prepare(
          `SELECT staff_id, weekday, start_min, end_min FROM working_hours
           WHERE business_id = ? AND staff_id IN (SELECT value FROM json_each(?)) ORDER BY start_min`,
        )
        .bind(this.#businessId, ids),
      this.#db
        .prepare(
          `SELECT staff_id, start_at AS start, end_at AS end FROM bookings
           WHERE business_id = ? AND staff_id IN (SELECT value FROM json_each(?))
             AND status = 'confirmed' AND start_at < ? AND end_at > ? AND id <> ?`,
        )
        .bind(this.#businessId, ids, to, from, ignoreBookingId),
      this.#db
        .prepare(
          `SELECT staff_id, start_at AS start, end_at AS end FROM time_off
           WHERE business_id = ? AND staff_id IN (SELECT value FROM json_each(?)) AND start_at < ? AND end_at > ?`,
        )
        .bind(this.#businessId, ids, to, from),
    ]);
    return {
      hours: hours!.results as Schedule["hours"],
      busy: [...bookings!.results, ...off!.results] as Schedule["busy"],
    };
  }

  // --- Клиенты ---

  async upsertClient(telegramUserId: number, name: string | null, now: number): Promise<Client> {
    const row = await this.#db
      .prepare(
        `INSERT INTO clients (business_id, telegram_user_id, name, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (business_id, telegram_user_id) DO UPDATE SET name = excluded.name
         RETURNING id, telegram_user_id, name, locale`,
      )
      .bind(this.#businessId, telegramUserId, name, now)
      .first<Client>();
    return row!;
  }

  async client(id: number): Promise<Client | null> {
    return this.#db
      .prepare("SELECT id, telegram_user_id, name, locale FROM clients WHERE business_id = ? AND id = ?")
      .bind(this.#businessId, id)
      .first<Client>();
  }

  async setLocale(clientId: number, locale: Locale): Promise<void> {
    await this.#db
      .prepare("UPDATE clients SET locale = ? WHERE business_id = ? AND id = ?")
      .bind(locale, this.#businessId, clientId)
      .run();
  }

  // --- Записи ---

  async activeBookings(clientId: number, now: number): Promise<Booking[]> {
    const r = await this.#db
      .prepare(
        `SELECT ${BOOKING_COLUMNS} FROM bookings b ${BOOKING_JOINS}
         WHERE b.business_id = ? AND b.client_id = ? AND b.status = 'confirmed' AND b.start_at > ?
         ORDER BY b.start_at`,
      )
      .bind(this.#businessId, clientId, now)
      .all<Booking>();
    return r.results;
  }

  async insertBooking(
    b: { clientId: number; serviceId: number; staffId: number; startAt: number; endAt: number; price: number; currency: string; answers: Answer[] },
    maxActive: number,
    now: number,
  ): Promise<WriteResult> {
    return this.#write(
      // Лимит проверяется в том же операторе, чтобы его не обошли параллельные запросы.
      this.#db
        .prepare(
          `INSERT INTO bookings (business_id, client_id, service_id, staff_id, start_at, end_at, price, currency, created_at, updated_at, answers)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?11
           WHERE (SELECT COUNT(*) FROM bookings WHERE business_id = ?1 AND client_id = ?2
                  AND status = 'confirmed' AND start_at > ?9) < ?10`,
        )
        .bind(this.#businessId, b.clientId, b.serviceId, b.staffId, b.startAt, b.endAt, b.price, b.currency, now, maxActive, b.answers.length > 0 ? JSON.stringify(b.answers) : null),
      "limit",
    );
  }

  async moveBooking(id: number, clientId: number, startAt: number, endAt: number, now: number): Promise<WriteResult> {
    return this.#write(
      this.#db
        .prepare(
          `UPDATE bookings SET start_at = ?, end_at = ?, updated_at = ?
           WHERE business_id = ? AND id = ? AND client_id = ? AND status = 'confirmed' AND start_at > ?`,
        )
        .bind(startAt, endAt, now, this.#businessId, id, clientId, now),
      "not_found",
    );
  }

  async cancelBooking(id: number, clientId: number, now: number): Promise<WriteResult> {
    return this.#write(
      this.#db
        .prepare(
          `UPDATE bookings SET status = 'cancelled', updated_at = ?
           WHERE business_id = ? AND id = ? AND client_id = ? AND status = 'confirmed' AND start_at > ?`,
        )
        .bind(now, this.#businessId, id, clientId, now),
      "not_found",
    );
  }

  async #write(statement: D1PreparedStatement, whenUnchanged: WriteResult): Promise<WriteResult> {
    try {
      const r = await statement.run();
      return r.meta.changes > 0 ? "ok" : whenUnchanged;
    } catch (error) {
      const message = String((error as Error).message);
      if (message.includes("slot_taken")) return "slot_taken";
      if (message.includes("client_overlap")) return "client_overlap";
      throw error;
    }
  }

  // --- Диалог ---

  async conversation(clientId: number, now: number): Promise<Conversation> {
    const row = await this.#db
      .prepare(
        "SELECT draft, unclear_count, operator_until, updated_at, screen FROM conversations WHERE business_id = ? AND client_id = ?",
      )
      .bind(this.#businessId, clientId)
      .first<{ draft: string | null; unclear_count: number; operator_until: number; updated_at: number; screen: string | null }>();
    if (!row) return { draft: null, unclearCount: 0, operatorUntil: 0, screens: [], keyboardShown: false };
    const screen = row.screen ? (JSON.parse(row.screen) as { ids: number[]; keyboard: boolean }) : { ids: [], keyboard: false };
    const fresh = row.updated_at > now - DRAFT_TTL;
    return {
      draft: fresh && row.draft ? (JSON.parse(row.draft) as Draft) : null,
      unclearCount: fresh ? row.unclear_count : 0,
      operatorUntil: row.operator_until,
      screens: screen.ids,
      keyboardShown: screen.keyboard,
    };
  }

  async saveConversation(clientId: number, c: Conversation, now: number): Promise<void> {
    await this.#db
      .prepare(
        `INSERT INTO conversations (business_id, client_id, draft, unclear_count, operator_until, updated_at, screen)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (business_id, client_id) DO UPDATE SET draft = excluded.draft,
           unclear_count = excluded.unclear_count, operator_until = excluded.operator_until, updated_at = excluded.updated_at,
           screen = excluded.screen`,
      )
      .bind(this.#businessId, clientId, c.draft ? JSON.stringify(c.draft) : null, c.unclearCount, c.operatorUntil, now, JSON.stringify({ ids: c.screens, keyboard: c.keyboardShown }))
      .run();
  }

  // --- Подтверждения ---

  /** Новое предложение гасит предыдущие: у клиента всегда не больше одного действующего. */
  async createPending(clientId: number, action: PendingAction, now: number, ttl: number): Promise<string> {
    const id = crypto.randomUUID();
    await this.#db.batch([
      this.#dropPendingStatement(clientId, now),
      this.#db
        .prepare(
          "INSERT INTO pending_actions (id, business_id, client_id, payload, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(id, this.#businessId, clientId, JSON.stringify(action), now, now + ttl),
    ]);
    return id;
  }

  /** Забирает подтверждение ровно один раз; повторное нажатие получит null. */
  async consumePending(id: string, clientId: number, now: number): Promise<PendingAction | null> {
    const row = await this.#db
      .prepare(
        `UPDATE pending_actions SET consumed_at = ?1
         WHERE id = ?2 AND business_id = ?3 AND client_id = ?4 AND consumed_at IS NULL AND expires_at > ?1
         RETURNING payload`,
      )
      .bind(now, id, this.#businessId, clientId)
      .first<{ payload: string }>();
    return row ? (JSON.parse(row.payload) as PendingAction) : null;
  }

  async livePendingId(clientId: number, now: number): Promise<string | null> {
    const row = await this.#db
      .prepare(
        "SELECT id FROM pending_actions WHERE business_id = ? AND client_id = ? AND consumed_at IS NULL AND expires_at > ? LIMIT 1",
      )
      .bind(this.#businessId, clientId, now)
      .first<{ id: string }>();
    return row?.id ?? null;
  }

  async dropPending(clientId: number, now: number): Promise<void> {
    await this.#dropPendingStatement(clientId, now).run();
  }

  #dropPendingStatement(clientId: number, now: number): D1PreparedStatement {
    return this.#db
      .prepare("UPDATE pending_actions SET consumed_at = ? WHERE business_id = ? AND client_id = ? AND consumed_at IS NULL")
      .bind(now, this.#businessId, clientId);
  }

  // --- Оператор ---

  async linkOperatorMessage(messageId: number, clientId: number, now: number): Promise<void> {
    await this.#db
      .prepare("INSERT OR REPLACE INTO operator_messages (business_id, message_id, client_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(this.#businessId, messageId, clientId, now)
      .run();
  }

  async clientByOperatorMessage(messageId: number): Promise<Client | null> {
    const row = await this.#db
      .prepare("SELECT client_id FROM operator_messages WHERE business_id = ? AND message_id = ?")
      .bind(this.#businessId, messageId)
      .first<{ client_id: number }>();
    return row ? this.client(row.client_id) : null;
  }

  /** Подключает группу операторов по одноразовому коду из админки. */
  async claimOperatorCode(code: string, chatId: number, now: number): Promise<boolean> {
    const r = await this.#db
      .prepare(
        `UPDATE businesses SET operator_chat_id = ?, operator_code = NULL
         WHERE id = ? AND operator_code = ? AND operator_code_until > ?`,
      )
      .bind(chatId, this.#businessId, code, now)
      .run();
    return r.meta.changes > 0;
  }

  // --- Учёт обращений к модели ---

  /** Засчитывает обращение и сообщает, укладывается ли оно в суточные лимиты. */
  async claimModelCall(clientId: number, day: string, perClient: number, perBusiness: number): Promise<boolean> {
    const sql = `INSERT INTO llm_usage (business_id, client_id, day, calls) VALUES (?, ?, ?, 1)
      ON CONFLICT (business_id, client_id, day) DO UPDATE SET calls = calls + 1 RETURNING calls`;
    const own = await this.#db.prepare(sql).bind(this.#businessId, clientId, day).first<{ calls: number }>();
    if (own!.calls > perClient) return false;
    const total = await this.#db.prepare(sql).bind(this.#businessId, 0, day).first<{ calls: number }>();
    return total!.calls <= perBusiness;
  }

  async addUsage(day: string, u: { inputTokens: number; outputTokens: number; costMicro: number }, ownKey: boolean): Promise<void> {
    const cost = ownKey ? "own_cost_micro" : "cost_micro";
    await this.#db
      .prepare(
        `INSERT INTO llm_usage (business_id, client_id, day, input_tokens, output_tokens, ${cost}) VALUES (?, 0, ?, ?, ?, ?)
         ON CONFLICT (business_id, client_id, day) DO UPDATE SET input_tokens = input_tokens + excluded.input_tokens,
           output_tokens = output_tokens + excluded.output_tokens, ${cost} = ${cost} + excluded.${cost}`,
      )
      .bind(this.#businessId, day, u.inputTokens, u.outputTokens, u.costMicro)
      .run();
  }

  async bumpStats(day: string, metrics: string[]): Promise<void> {
    await this.#db.batch(
      metrics.map((metric) =>
        this.#db
          .prepare(
            `INSERT INTO daily_stats (business_id, day, metric, value) VALUES (?, ?, ?, 1)
             ON CONFLICT (business_id, day, metric) DO UPDATE SET value = value + 1`,
          )
          .bind(this.#businessId, day, metric),
      ),
    );
  }
}

/** Удаляет служебные записи, которые больше не нужны. Записи клиентов не трогает. */
export async function purgeExpired(db: D1Database, now: number): Promise<void> {
  const day = 86_400;
  await db.batch([
    db.prepare("DELETE FROM processed_updates WHERE created_at < ?").bind(now - 3 * day),
    db.prepare("DELETE FROM pending_actions WHERE expires_at < ?").bind(now - day),
    // В черновике могут быть ответы клиента.
    db.prepare("UPDATE conversations SET draft = NULL WHERE draft IS NOT NULL AND updated_at < ?").bind(now - day),
    db.prepare("DELETE FROM operator_messages WHERE created_at < ?").bind(now - 30 * day),
    db.prepare("DELETE FROM admin_sessions WHERE expires_at < ?").bind(now),
    db.prepare("DELETE FROM error_log WHERE created_at < ?").bind(now - 30 * day),
    db
      .prepare("DELETE FROM llm_usage WHERE client_id <> 0 AND day < ?")
      .bind(addDays(new Date(now * 1000).toISOString().slice(0, 10), -7)),
  ]);
}
