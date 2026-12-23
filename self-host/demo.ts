import { addDays, toEpoch, toLocal, weekday } from "../src/domain/time.ts";

const TZ = "Asia/Almaty";
const CLIENTS = ["Алия", "Марат", "Елена", "Нурлан", "Диана", "Ержан", "Ольга", "Самат", "Жанна", "Тимур", "Асель", "Павел"];
const SERVICES = { 1: [60, 7000], 2: [90, 9000], 3: [120, 20000] } as const;

/** Вымышленная история за 45 дней и записи на неделю вперёд, чтобы аналитика не была пустой. */
export function demoHistory(now: number): string[] {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const today = toLocal(now, TZ).date;
  const sql = CLIENTS.map(
    (name, i) =>
      `INSERT INTO clients (id, business_id, telegram_user_id, name, locale, created_at) VALUES (${i + 1}, 'demo-salon', ${900_001 + i}, '${name}', 'ru', ${now - 46 * 86_400})`,
  );
  for (let d = -45; d <= 6; d++) {
    const date = addDays(today, d);
    if (weekday(date) === 7) continue;
    [600, 840, 980].forEach((minute, slot) => {
      for (const staff of [1, 2]) {
        if (random() > (d > 0 ? 0.35 : 0.45 + (d + 45) / 150)) continue;
        const service = staff === 1 ? (random() < 0.65 ? 1 : 3) : random() < 0.7 ? 2 : 1;
        const [duration, price] = SERVICES[service];
        const start = toEpoch(date, minute, TZ);
        const created = Math.min(start - Math.floor((0.2 + random() * 3) * 86_400), now - 600);
        const client = ((d + 45) * 5 + slot * 2 + staff) % CLIENTS.length + 1;
        const status = random() < 0.13 ? "cancelled" : "confirmed";
        sql.push(
          `INSERT INTO bookings (business_id, client_id, service_id, staff_id, start_at, end_at, price, currency, status, created_at, updated_at)
           VALUES ('demo-salon', ${client}, ${service}, ${staff}, ${start}, ${start + duration * 60}, ${price}, 'KZT', '${status}', ${created}, ${created})`,
        );
      }
    });
    if (d > 0) continue;
    const messages = 6 + Math.floor(random() * 14);
    const fallback = d === -12 ? 7 : random() < 0.3 ? 1 : 0;
    const stats: Record<string, number> = {
      msg_model: messages, msg_fallback: fallback, operator: random() < 0.4 ? 1 : 0, "intent:book": Math.ceil(messages * 0.5) + fallback,
      "intent:services": Math.ceil(messages * 0.2), "intent:my_bookings": Math.floor(messages * 0.1), "intent:cancel": Math.floor(messages * 0.08), "intent:greeting": Math.floor(messages * 0.1),
    };
    for (const [metric, value] of Object.entries(stats)) {
      if (value > 0) sql.push(`INSERT INTO daily_stats (business_id, day, metric, value) VALUES ('demo-salon', '${date}', '${metric}', ${value})`);
    }
    sql.push(
      `INSERT INTO llm_usage (business_id, client_id, day, calls, input_tokens, output_tokens, cost_micro) VALUES ('demo-salon', 0, '${date}', ${messages}, ${messages * 1900}, ${messages * 110}, ${messages * 245})`,
    );
  }
  return sql;
}

/** Подключает бота эмулятора и ключ модели через ту же админку, что и человек. */
export async function connectDemo(worker: string, adminKey: string, botToken: string, llmKey: string | undefined): Promise<void> {
  const headers = { "content-type": "application/json", "x-easyqueue-admin": "1", cookie: "" };
  const call = async (method: string, path: string, body: unknown) => {
    const r = await fetch(`${worker}/api${path}`, { method, headers, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r;
  };
  const session = await call("POST", "/session", { key: adminKey });
  headers.cookie = session.headers.get("set-cookie")!.split(";")[0]!;
  await call("PUT", "/b/demo-salon/bot", { token: botToken });
  if (llmKey) await call("PUT", "/platform/api-key", { key: llmKey });
  await call("DELETE", "/session", {});
}
