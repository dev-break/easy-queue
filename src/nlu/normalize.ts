import { isValidDate, parseTime } from "../domain/time.ts";
import type { ModelOutput, NluRequest, Understanding } from "./types.ts";

/** Отбрасывает всё, чего нет в справочнике предприятия или что не является датой и временем. */
export function normalize(output: ModelOutput, request: NluRequest): Understanding {
  const date = (value: string | null) => (value && isValidDate(value) ? value : null);
  const time = (value: string | null) => (value ? parseTime(value) : null);
  return {
    intent: output.intent,
    language: output.language,
    serviceId: request.services.some((s) => s.id === output.service_id) ? output.service_id : null,
    staffId: request.staff.some((s) => s.id === output.staff_id) ? output.staff_id : null,
    date: date(output.date),
    time: time(output.time),
    timeFrom: time(output.time_from),
    timeTo: time(output.time_to),
    currentBookingDate: date(output.current_booking_date),
  };
}
