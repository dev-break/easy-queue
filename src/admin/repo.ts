import { type BusinessConfig, parseConfig } from "../domain/config.ts";
import type { Locale } from "../nlu/types.ts";
import type { BusinessInput, ServiceInput, StaffInput } from "./schemas.ts";

export interface AdminBooking {
  id: number;
  start_at: number;
  end_at: number;
  status: "confirmed" | "cancelled";
  price: number;
  currency: string;
  service: string;
  staff: string;
  client: string | null;
  created_at: number;
  answers: { question: string; answer: string }[];
}

/** Данные одного предприятия для админки. Как и в TenantRepo, id предприятия входит в каждый запрос. */
export class AdminRepo {
  readonly #db: D1Database;
  readonly #id: string;
  constructor(db: D1Database, businessId: string) {
    this.#db = db;
    this.#id = businessId;
  }

  async #all<T>(sql: string, ...args: unknown[]): Promise<T[]> {
    return (await this.#db.prepare(sql).bind(...args).all<T>()).results;
  }

  // --- Организация ---

  async business() {
    const row = await this.#db
      .prepare(`SELECT id, name, timezone, default_locale, address, phone, slot_step_min, min_lead_min, horizon_days, max_active,
                       active, config, bot_username, operator_chat_id, llm_model FROM businesses WHERE id = ?`)
      .bind(this.#id)
      .first<Omit<BusinessInput, "active"> & { id: string; active: number; config: string; bot_username: string | null; operator_chat_id: number | null; llm_model: string | null }>();
    return { ...row!, active: Boolean(row!.active), config: parseConfig(row!.config) };
  }

  async saveConfig(config: BusinessConfig): Promise<void> {
    await this.#db.prepare("UPDATE businesses SET config = ? WHERE id = ?").bind(JSON.stringify(config), this.#id).run();
  }

  async saveBusiness(b: BusinessInput): Promise<void> {
    await this.#db
      .prepare(
        `UPDATE businesses SET name = ?, timezone = ?, default_locale = ?, address = ?, phone = ?,
           slot_step_min = ?, min_lead_min = ?, horizon_days = ?, max_active = ?, active = ? WHERE id = ?`,
      )
      .bind(
        b.name, b.timezone, b.default_locale, b.address, b.phone,
        b.slot_step_min, b.min_lead_min, b.horizon_days, b.max_active, Number(b.active), this.#id,
      )
      .run();
  }

  // --- Подключения ---

  async setOperatorCode(code: string, until: number): Promise<void> {
    await this.#db.prepare("UPDATE businesses SET operator_code = ?, operator_code_until = ? WHERE id = ?").bind(code, until, this.#id).run();
  }

  /** Засчитывает переписывание приветствия; false: дневной предел исчерпан. */
  async claimGreeting(day: string, limit: number): Promise<boolean> {
    const row = await this.#db
      .prepare(
        `INSERT INTO daily_stats (business_id, day, metric, value) VALUES (?, ?, 'greeting', 1)
         ON CONFLICT (business_id, day, metric) DO UPDATE SET value = value + 1 RETURNING value`,
      )
      .bind(this.#id, day)
      .first<{ value: number }>();
    return row!.value <= limit;
  }

  async removeOperators(): Promise<void> {
    await this.#db.prepare("UPDATE businesses SET operator_chat_id = NULL WHERE id = ?").bind(this.#id).run();
  }

  async setModel(model: string | null): Promise<void> {
    await this.#db.prepare("UPDATE businesses SET llm_model = ? WHERE id = ?").bind(model, this.#id).run();
  }

  // --- Услуги ---

  async services(now: number) {
    const [services, links, upcoming] = await Promise.all([
      this.#all<Omit<ServiceInput, "active" | "staff_ids"> & { id: number; active: number }>(
        `SELECT id, name_ru, name_kk, name_uz, name_en, duration_min, price, currency, active
         FROM services WHERE business_id = ? ORDER BY active DESC, id`,
        this.#id,
      ),
      this.#links(),
      this.#upcoming("service_id", now),
    ]);
    return services.map((s) => ({
      ...s,
      active: Boolean(s.active),
      staff_ids: links.filter((l) => l.service_id === s.id).map((l) => l.staff_id),
      upcoming: upcoming.get(s.id) ?? 0,
    }));
  }

  /** id = null: новая услуга. Возвращает false, если услуги нет в этой организации. */
  async saveService(id: number | null, s: ServiceInput): Promise<boolean> {
    const values = [s.name_ru, s.name_kk, s.name_uz, s.name_en, s.duration_min, s.price, s.currency, Number(s.active)];
    const row = await (id === null
      ? this.#db
          .prepare(
            `INSERT INTO services (name_ru, name_kk, name_uz, name_en, duration_min, price, currency, active, business_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
          )
          .bind(...values, this.#id)
      : this.#db
          .prepare(
            `UPDATE services SET name_ru = ?, name_kk = ?, name_uz = ?, name_en = ?, duration_min = ?, price = ?, currency = ?, active = ?
             WHERE business_id = ? AND id = ? RETURNING id`,
          )
          .bind(...values, this.#id, id)
    ).first<{ id: number }>();
    if (!row) return false;
    await this.#db.batch([
      this.#db.prepare("DELETE FROM staff_services WHERE business_id = ? AND service_id = ?").bind(this.#id, row.id),
      // Выборка из staff отбрасывает id чужих сотрудников.
      this.#db
        .prepare(
          `INSERT INTO staff_services (business_id, staff_id, service_id)
           SELECT business_id, id, ? FROM staff WHERE business_id = ? AND id IN (SELECT value FROM json_each(?))`,
        )
        .bind(row.id, this.#id, JSON.stringify(s.staff_ids)),
    ]);
    return true;
  }

  // --- Сотрудники ---

  async staff(now: number) {
    const [staff, links, hours, off, upcoming] = await Promise.all([
      this.#all<{ id: number; name: string; active: number }>(
        "SELECT id, name, active FROM staff WHERE business_id = ? ORDER BY active DESC, id",
        this.#id,
      ),
      this.#links(),
      this.#all<{ staff_id: number; weekday: number; start_min: number; end_min: number }>(
        "SELECT staff_id, weekday, start_min, end_min FROM working_hours WHERE business_id = ? ORDER BY weekday, start_min",
        this.#id,
      ),
      this.#all<{ id: number; staff_id: number; start_at: number; end_at: number }>(
        "SELECT id, staff_id, start_at, end_at FROM time_off WHERE business_id = ? AND end_at > ? ORDER BY start_at",
        this.#id,
        now,
      ),
      this.#upcoming("staff_id", now),
    ]);
    return staff.map((m) => ({
      ...m,
      active: Boolean(m.active),
      service_ids: links.filter((l) => l.staff_id === m.id).map((l) => l.service_id),
      hours: hours.filter((h) => h.staff_id === m.id).map(({ staff_id: _, ...h }) => h),
      time_off: off.filter((o) => o.staff_id === m.id).map(({ staff_id: _, ...o }) => o),
      upcoming: upcoming.get(m.id) ?? 0,
    }));
  }

  async saveStaff(id: number | null, m: StaffInput): Promise<boolean> {
    const row = await (id === null
      ? this.#db.prepare("INSERT INTO staff (name, active, business_id) VALUES (?, ?, ?) RETURNING id").bind(m.name, Number(m.active), this.#id)
      : this.#db
          .prepare("UPDATE staff SET name = ?, active = ? WHERE business_id = ? AND id = ? RETURNING id")
          .bind(m.name, Number(m.active), this.#id, id)
    ).first<{ id: number }>();
    if (!row) return false;
    await this.#db.batch([
      this.#db.prepare("DELETE FROM staff_services WHERE business_id = ? AND staff_id = ?").bind(this.#id, row.id),
      this.#db
        .prepare(
          `INSERT INTO staff_services (business_id, staff_id, service_id)
           SELECT business_id, ?, id FROM services WHERE business_id = ? AND id IN (SELECT value FROM json_each(?))`,
        )
        .bind(row.id, this.#id, JSON.stringify(m.service_ids)),
      this.#db.prepare("DELETE FROM working_hours WHERE business_id = ? AND staff_id = ?").bind(this.#id, row.id),
      ...m.hours.map((h) =>
        this.#db
          .prepare("INSERT INTO working_hours (business_id, staff_id, weekday, start_min, end_min) VALUES (?, ?, ?, ?, ?)")
          .bind(this.#id, row.id, h.weekday, h.start_min, h.end_min),
      ),
    ]);
    return true;
  }

  /** Возвращает число уже существующих записей на это время или null, если сотрудника нет. */
  async addTimeOff(staffId: number, start: number, end: number): Promise<number | null> {
    const added = await this.#db
      .prepare(
        `INSERT INTO time_off (business_id, staff_id, start_at, end_at)
         SELECT business_id, id, ?, ? FROM staff WHERE business_id = ? AND id = ?`,
      )
      .bind(start, end, this.#id, staffId)
      .run();
    if (added.meta.changes === 0) return null;
    const row = await this.#db
      .prepare(
        `SELECT COUNT(*) AS n FROM bookings
         WHERE business_id = ? AND staff_id = ? AND status = 'confirmed' AND start_at < ? AND end_at > ?`,
      )
      .bind(this.#id, staffId, end, start)
      .first<{ n: number }>();
    return row!.n;
  }

  async deleteTimeOff(id: number): Promise<boolean> {
    const r = await this.#db.prepare("DELETE FROM time_off WHERE business_id = ? AND id = ?").bind(this.#id, id).run();
    return r.meta.changes > 0;
  }

  // --- Записи ---

  async bookings(from: number, to: number): Promise<AdminBooking[]> {
    const rows = await this.#all<Omit<AdminBooking, "answers"> & { answers: string | null }>(
      `SELECT b.id, b.start_at, b.end_at, b.status, b.price, b.currency, b.created_at, b.answers,
              s.name_ru AS service, m.name AS staff, c.name AS client
       FROM bookings b
       JOIN services s ON s.business_id = b.business_id AND s.id = b.service_id
       JOIN staff m ON m.business_id = b.business_id AND m.id = b.staff_id
       JOIN clients c ON c.business_id = b.business_id AND c.id = b.client_id
       WHERE b.business_id = ? AND b.start_at >= ? AND b.start_at < ? ORDER BY b.start_at, b.id LIMIT 2000`,
      this.#id,
      from,
      to,
    );
    return rows.map((r) => ({ ...r, answers: r.answers ? JSON.parse(r.answers) : [] }));
  }

  /** Отменяет предстоящую запись и возвращает, кому об этом сообщить. */
  async cancelBooking(id: number, now: number): Promise<{ client_id: number; start_at: number } | null> {
    return this.#db
      .prepare(
        `UPDATE bookings SET status = 'cancelled', updated_at = ?1
         WHERE business_id = ?2 AND id = ?3 AND status = 'confirmed' AND start_at > ?1 RETURNING client_id, start_at`,
      )
      .bind(now, this.#id, id)
      .first();
  }

  async bookingForNotice(id: number) {
    return this.#db
      .prepare(
        `SELECT b.start_at, s.name_ru, s.name_kk, s.name_uz, s.name_en, m.name AS staff_name, c.telegram_user_id, c.locale
         FROM bookings b
         JOIN services s ON s.business_id = b.business_id AND s.id = b.service_id
         JOIN staff m ON m.business_id = b.business_id AND m.id = b.staff_id
         JOIN clients c ON c.business_id = b.business_id AND c.id = b.client_id
         WHERE b.business_id = ? AND b.id = ?`,
      )
      .bind(this.#id, id)
      .first<{
        start_at: number;
        name_ru: string;
        name_kk: string | null;
        name_uz: string | null;
        name_en: string | null;
        staff_name: string;
        telegram_user_id: number;
        locale: Locale | null;
      }>();
  }

  // --- Аналитика ---

  /**
   * from и to: границы периода в секундах, offset: сдвиг местного времени.
   * Сдвиг берётся на сегодня; в поясах с переводом часов граница суток может отличаться на час.
   */
  async bookingStats(from: number, to: number, offset: number) {
    const [created, services, staff] = await Promise.all([
      this.#all<{ day: string; status: string; n: number }>(
        `SELECT date(created_at + ?, 'unixepoch') AS day, status, COUNT(*) AS n FROM bookings
         WHERE business_id = ? AND created_at >= ? AND created_at < ? GROUP BY day, status`,
        offset, this.#id, from, to,
      ),
      this.#top("services", "service_id", "name_ru", from, to),
      this.#top("staff", "staff_id", "name", from, to),
    ]);
    return { created, services, staff };
  }

  #top(table: "services" | "staff", key: "service_id" | "staff_id", name: "name_ru" | "name", from: number, to: number) {
    return this.#all<{ name: string; n: number }>(
      `SELECT x.${name} AS name, COUNT(*) AS n FROM bookings b JOIN ${table} x ON x.business_id = b.business_id AND x.id = b.${key}
       WHERE b.business_id = ? AND b.status = 'confirmed' AND b.created_at >= ? AND b.created_at < ?
       GROUP BY x.id ORDER BY n DESC, x.id LIMIT 8`,
      this.#id, from, to,
    );
  }

  /** Стоимость визитов, которые состоялись в периоде, по валютам. */
  async revenue(from: number, to: number) {
    return this.#all<{ currency: string; total: number }>(
      `SELECT currency, SUM(price) AS total FROM bookings
       WHERE business_id = ? AND status = 'confirmed' AND start_at >= ? AND start_at < ? GROUP BY currency ORDER BY total DESC`,
      this.#id, from, to,
    );
  }

  async createdTotals(from: number, to: number) {
    const row = await this.#db
      .prepare(
        `SELECT COUNT(*) AS created, COALESCE(SUM(status = 'cancelled'), 0) AS cancelled
         FROM bookings WHERE business_id = ? AND created_at >= ? AND created_at < ?`,
      )
      .bind(this.#id, from, to)
      .first<{ created: number; cancelled: number }>();
    return row!;
  }

  async upcomingTotal(now: number): Promise<number> {
    const row = await this.#db
      .prepare("SELECT COUNT(*) AS n FROM bookings WHERE business_id = ? AND status = 'confirmed' AND start_at > ?")
      .bind(this.#id, now)
      .first<{ n: number }>();
    return row!.n;
  }

  async assistantStats(fromDay: string, toDay: string) {
    const [stats, usage] = await Promise.all([
      this.#all<{ day: string; metric: string; value: number }>(
        "SELECT day, metric, value FROM daily_stats WHERE business_id = ? AND day BETWEEN ? AND ?",
        this.#id, fromDay, toDay,
      ),
      this.#db
        .prepare(
          `SELECT COALESCE(SUM(calls), 0) AS calls, COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens,
                  COALESCE(SUM(cost_micro), 0) AS cost_micro,
                  COALESCE(SUM(own_cost_micro), 0) AS own_cost_micro
           FROM llm_usage WHERE business_id = ? AND client_id = 0 AND day BETWEEN ? AND ?`,
        )
        .bind(this.#id, fromDay, toDay)
        .first<{ calls: number; tokens: number; cost_micro: number; own_cost_micro: number }>(),
    ]);
    return { stats, usage: usage! };
  }

  async errors(from: number) {
    return this.#all<{ code: string; detail: string | null; n: number; last_at: number }>(
      `SELECT code, detail, COUNT(*) AS n, MAX(created_at) AS last_at FROM error_log
       WHERE business_id = ? AND created_at >= ? GROUP BY code, detail ORDER BY last_at DESC LIMIT 20`,
      this.#id, from,
    );
  }

  // --- Общее ---

  #links() {
    return this.#all<{ staff_id: number; service_id: number }>(
      "SELECT staff_id, service_id FROM staff_services WHERE business_id = ?",
      this.#id,
    );
  }

  async #upcoming(column: "service_id" | "staff_id", now: number): Promise<Map<number, number>> {
    const rows = await this.#all<{ id: number; n: number }>(
      `SELECT ${column} AS id, COUNT(*) AS n FROM bookings
       WHERE business_id = ? AND status = 'confirmed' AND start_at > ? GROUP BY ${column}`,
      this.#id, now,
    );
    return new Map(rows.map((r) => [r.id, r.n]));
  }
}
