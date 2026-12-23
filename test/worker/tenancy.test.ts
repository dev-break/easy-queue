import { beforeEach, describe, expect, it } from "vitest";
import { TenantRepo } from "../../src/db/tenant-repo.ts";
import { createApp } from "../../src/index.ts";
import { at, Bot, count, env, NOW, reset } from "./helpers.ts";

const FRI = "2026-12-25";
let salon: Bot;
let barber: Bot;
beforeEach(async () => {
  await reset();
  salon = new Bot();
  barber = new Bot("demo-barber", "barber-secret");
});

describe("изоляция предприятий", () => {
  it("секрет одного предприятия не подходит к другому", async () => {
    expect((await new Bot("demo-barber", "salon-secret").text("привет")).status).toBe(403);
    expect((await new Bot("demo-salon", "").text("привет")).status).toBe(403);
    expect((await new Bot("unknown", "x").text("привет")).status).toBe(403);
    expect((await new Bot("constructor", "x").text("привет")).status).toBe(403);
    expect((await createApp().request("/telegram/demo-salon", {}, env)).status).toBe(404);
    expect(await count("clients")).toBe(0);
  });

  it("один человек в двух ботах видит только записи этого предприятия", async () => {
    await salon.book(1, 1, at(FRI, 15));
    await barber.press("m:my");
    expect(barber.last().text).not.toContain("Айгуль");
    expect(barber.buttons().some((b) => /^[rc]:/.test(b.callback_data))).toBe(false);
    await salon.press("m:my");
    expect(salon.last().text).toContain("Айгуль");
  });

  it("чужая запись недоступна для отмены и переноса", async () => {
    await salon.book(1, 1, at(FRI, 15), 100);
    const { id } = (await env.DB.prepare("SELECT id FROM bookings").first<{ id: number }>())!;
    for (const [bot, user] of [[barber, 100], [salon, 555]] as const) {
      await bot.press(`c:x:${id}`, user);
      await bot.press(`r:t:${id}:${at(FRI, 17)}`, user);
      expect(bot.messages(user).some((m) => JSON.stringify(m).includes('"ok:'))).toBe(false);
    }
    expect(await count("bookings WHERE status = 'confirmed' AND start_at = ?", at(FRI, 15))).toBe(1);
  });

  it("чужое подтверждение не срабатывает", async () => {
    await salon.press(`b:t:1:1:${at(FRI, 15)}`, 100);
    const token = salon.confirmButton(100);
    await salon.press(token, 555);
    await barber.press(token, 100);
    expect(await count("bookings")).toBe(0);
    await salon.press(token, 100);
    expect(await count("bookings")).toBe(1);
  });

  it("услуги и цены другого предприятия не видны", async () => {
    await salon.press("m:svc");
    expect(salon.last().text).not.toContain("Мужская");
    await salon.press(`b:t:4:3:${at(FRI, 15)}`);
    expect(salon.buttons().some((b) => b.callback_data.startsWith("ok:"))).toBe(false);
  });

  it("база не позволяет связать данные разных предприятий", async () => {
    const client = await new TenantRepo(env.DB, "demo-salon").upsertClient(1, null, NOW);
    const foreign = new TenantRepo(env.DB, "demo-salon").insertBooking(
      { clientId: client.id, serviceId: 1, staffId: 3, startAt: at(FRI, 15), endAt: at(FRI, 16), price: 1, currency: "KZT", answers: [] }, 5, NOW,
    );
    await expect(foreign).rejects.toThrow(/FOREIGN KEY/);
  });
});
