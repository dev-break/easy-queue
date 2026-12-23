import type { Booking, Business, PendingAction, Schedule, Service, TenantRepo, WriteResult } from "../db/tenant-repo.ts";
import { freeStarts, type Slot } from "./slots.ts";
import { addDays, toEpoch, toLocal, weekday } from "./time.ts";

export type BookingOutcome = WriteResult | "changed" | "closed";

/** Единственное место, где меняется расписание. Каждое изменение проверяется здесь и ещё раз триггером в базе. */
export class Scheduling {
  readonly #repo: TenantRepo;
  readonly #business: Business;
  readonly #now: number;
  constructor(repo: TenantRepo, business: Business, now: number) {
    this.#repo = repo;
    this.#business = business;
    this.#now = now;
  }

  today(): string {
    return toLocal(this.#now, this.#business.timezone).date;
  }

  /** Можно ли вообще предлагать эту дату: не прошла и не дальше горизонта записи. */
  inHorizon(date: string): boolean {
    return date >= this.today() && date < addDays(this.today(), this.#business.horizon_days);
  }

  /** Свободные интервалы по дням. staffIds перечислены в порядке предпочтения. */
  async availability(
    staffIds: number[],
    durationMin: number,
    from: string,
    days: number,
    ignoreBookingId?: number,
  ): Promise<Map<string, Slot[]>> {
    const tz = this.#business.timezone;
    const schedule = await this.#repo.schedule(
      staffIds,
      toEpoch(from, 0, tz),
      toEpoch(addDays(from, days), 0, tz),
      ignoreBookingId,
    );
    const result = new Map<string, Slot[]>();
    for (let i = 0; i < days; i++) {
      const date = addDays(from, i);
      const slots = this.inHorizon(date) ? this.#daySlots(schedule, staffIds, durationMin, date) : [];
      if (slots.length > 0) result.set(date, slots);
    }
    return result;
  }

  async daySlots(staffIds: number[], durationMin: number, date: string, ignoreBookingId?: number): Promise<Slot[]> {
    return (await this.availability(staffIds, durationMin, date, 1, ignoreBookingId)).get(date) ?? [];
  }

  async allDays(staffIds: number[], durationMin: number, ignoreBookingId?: number): Promise<Map<string, Slot[]>> {
    return this.availability(staffIds, durationMin, this.today(), this.#business.horizon_days, ignoreBookingId);
  }

  /** Одно время показываем один раз, даже если свободны несколько сотрудников. */
  #daySlots(schedule: Schedule, staffIds: number[], durationMin: number, date: string): Slot[] {
    const { timezone, slot_step_min, min_lead_min } = this.#business;
    const byStart = new Map<number, Slot>();
    for (const staffId of staffIds) {
      const work = schedule.hours
        .filter((h) => h.staff_id === staffId && h.weekday === weekday(date))
        .map((h) => ({ start: toEpoch(date, h.start_min, timezone), end: toEpoch(date, h.end_min, timezone) }));
      const busy = schedule.busy.filter((b) => b.staff_id === staffId);
      const notBefore = this.#now + min_lead_min * 60;
      for (const start of freeStarts(work, busy, durationMin * 60, slot_step_min * 60, notBefore)) {
        if (!byStart.has(start)) byStart.set(start, { start, staffId });
      }
    }
    return [...byStart.values()].sort((a, b) => a.start - b.start);
  }

  async #isFree(staffId: number, durationMin: number, startAt: number, ignoreBookingId?: number): Promise<boolean> {
    const { date } = toLocal(startAt, this.#business.timezone);
    const slots = await this.daySlots([staffId], durationMin, date, ignoreBookingId);
    return slots.some((s) => s.start === startAt);
  }

  async create(clientId: number, a: Extract<PendingAction, { kind: "create" }>): Promise<BookingOutcome> {
    const service: Service | null = await this.#repo.service(a.serviceId);
    if (!service) return "changed";
    // Клиент подтвердил конкретную цену и длительность; другие условия требуют нового согласия.
    if (service.price !== a.price || a.startAt + service.duration_min * 60 !== a.endAt) return "changed";
    const staff = await this.#repo.staffForService(a.serviceId);
    if (!staff.some((s) => s.id === a.staffId)) return "changed";
    if (!(await this.#isFree(a.staffId, service.duration_min, a.startAt))) return "slot_taken";
    return this.#repo.insertBooking(
      { ...a, clientId, currency: service.currency },
      this.#business.max_active,
      this.#now,
    );
  }

  /** Разрешает ли организация клиенту самому менять эту запись сейчас. */
  canChange(kind: "reschedule" | "cancel", booking: Pick<Booking, "start_at">): boolean {
    const { allowReschedule, allowCancel, changeLeadMin } = this.#business.config;
    return (kind === "cancel" ? allowCancel : allowReschedule) && booking.start_at - this.#now >= changeLeadMin * 60;
  }

  async reschedule(clientId: number, booking: Booking, startAt: number): Promise<BookingOutcome> {
    if (!this.canChange("reschedule", booking)) return "closed";
    const staff = await this.#repo.staffForService(booking.service_id);
    if (!staff.some((s) => s.id === booking.staff_id)) return "changed";
    const duration = booking.end_at - booking.start_at;
    if (!(await this.#isFree(booking.staff_id, duration / 60, startAt, booking.id))) return "slot_taken";
    return this.#repo.moveBooking(booking.id, clientId, startAt, startAt + duration, this.#now);
  }

  async cancel(clientId: number, booking: Booking): Promise<BookingOutcome> {
    if (!this.canChange("cancel", booking)) return "closed";
    return this.#repo.cancelBooking(booking.id, clientId, this.#now);
  }
}
