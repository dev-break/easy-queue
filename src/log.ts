import { redact } from "./nlu/redact.ts";

/** Ошибка без текста сообщений и идентификаторов клиентов. */
export async function logError(
  db: D1Database,
  now: number,
  businessId: string | null,
  code: string,
  error: unknown,
): Promise<void> {
  const detail = error instanceof Error ? redact(`${error.name}: ${error.message}`).slice(0, 200) : null;
  console.error(JSON.stringify({ level: "error", code, business_id: businessId, detail }));
  try {
    await db
      .prepare("INSERT INTO error_log (business_id, code, detail, created_at) VALUES (?, ?, ?, ?)")
      .bind(businessId, code, detail, now)
      .run();
  } catch {
    // Сбой журнала не должен ломать ответ клиенту; запись уже есть в console.
  }
}
