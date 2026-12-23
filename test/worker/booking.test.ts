import { beforeEach, describe, expect, it } from "vitest";
import { TenantRepo } from "../../src/db/tenant-repo.ts";
import { toEpoch, toLocal, weekday } from "../../src/domain/time.ts";
import { at, Bot, count, env, NOW, reset } from "./helpers.ts";

const THU = "2026-12-24";
const FRI = "2026-12-25";
const SUN = "2026-12-27";
const active = "bookings WHERE status = 'confirmed'";
let bot: Bot;
beforeEach(async () => {
  await reset();
  bot = new Bot();
});

describe("время", () => {
  it("переводит местное время в UTC и обратно", () => {
    expect(new Date(NOW * 1000).toISOString()).toBe("2026-12-24T04:00:00.000Z");
    expect(toLocal(NOW, "Asia/Almaty")).toEqual({ date: THU, minutes: 540 });
    expect(weekday(THU)).toBe(4);
    expect(weekday(SUN)).toBe(7);
  });
  it("учитывает перевод часов", () => {
    expect(new Date(toEpoch("2026-07-01", 600, "Europe/Berlin") * 1000).toISOString()).toBe("2026-07-01T08:00:00.000Z");
    expect(new Date(toEpoch("2026-12-01", 600, "Europe/Berlin") * 1000).toISOString()).toBe("2026-12-01T09:00:00.000Z");
  });
});

describe("запись", () => {
  it("создаётся только после подтверждения", async () => {
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    expect(bot.last().text).toContain("Проверьте запись");
    expect(bot.last().text).toContain("7\u00a0000\u00a0₸");
    expect(await count(active)).toBe(0);
    await bot.press(bot.confirmButton());
    expect(bot.last().text).toContain("вы записаны");
    expect(await count(`${active} AND start_at = ? AND staff_id = 1`, at(FRI, 15))).toBe(1);
  });

  it("не создаётся после отказа", async () => {
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    const ok = bot.confirmButton();
    await bot.press("no");
    await bot.press(ok);
    expect(bot.last().text).toContain("уже не действует");
    expect(await count(active)).toBe(0);
  });

  it("подтверждение действует 10 минут", async () => {
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    bot.now += 601;
    await bot.press(bot.confirmButton());
    expect(bot.last().text).toContain("уже не действует");
    expect(await count(active)).toBe(0);
  });

  it("новое предложение отменяет предыдущее", async () => {
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    const old = bot.confirmButton();
    await bot.press(`b:t:1:1:${at(FRI, 17)}`);
    await bot.press(old);
    expect(await count(active)).toBe(0);
  });

  it("требует нового согласия, если цена изменилась", async () => {
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    await env.DB.prepare("UPDATE services SET price = 9999 WHERE id = 1").run();
    await bot.press(bot.confirmButton());
    expect(bot.last().text).toContain("Условия записи изменились");
    expect(await count(active)).toBe(0);
  });

  it("не предлагает перерыв, выходной, прошедшее время и часы раньше минимального запаса", async () => {
    bot.now = at(THU, 10, 5);
    await bot.press(`b:d:1:1:20261224`);
    const times = bot.buttons().map((b) => b.text).filter((t) => /^\d\d:\d\d$/.test(t));
    expect(times[0]).toBe("11:00"); // 10:30 раньше, чем через 30 минут
    expect(times).toContain("12:00");
    expect(times).not.toContain("12:30"); // часовая услуга заходит на перерыв 13:00-14:00
    expect(times).not.toContain("13:00");
    expect(times.at(-1)).toBe("18:00");
    await bot.press(`b:d:1:1:20261227`);
    expect(bot.last().text).toContain("подходящего времени нет");
  });

  it("отклоняет подделанные кнопки: нерабочее время, прошлое, чужая услуга мастера", async () => {
    for (const data of [
      `b:t:1:1:${at(FRI, 3)}`, `b:t:1:1:${at("2026-12-23", 15)}`, `b:t:1:1:${at("2027-03-01", 15)}`,
      `b:t:1:1:${at(FRI, 15) + 7 * 60}`, "b:t:1:1:NaN", "b:d:1:1:99999999", "b:t:999:1:1", "r:s:999", "x", "",
    ]) {
      await bot.press(data);
      expect(bot.buttons().some((b) => b.callback_data.startsWith("ok:")), data).toBe(false);
    }
    expect(await count(active)).toBe(0);
    expect(await count("error_log")).toBe(0);
  });

  it("ограничивает число активных записей", async () => {
    for (const h of [10, 11, 14, 15, 16]) await bot.book(1, 1, at(FRI, h));
    expect(await count(active)).toBe(5);
    await bot.book(1, 1, at(FRI, 17));
    expect(bot.last().text).toContain("максимальное число");
    expect(await count(active)).toBe(5);
  });
});

describe("конфликты интервалов", () => {
  it("20 одновременных подтверждений одного времени дают ровно одну запись", async () => {
    const users = Array.from({ length: 20 }, (_, i) => 200 + i);
    for (const u of users) await bot.press(`b:t:2:2:${at(FRI, 15)}`, u);
    const tokens = users.map((u) => bot.confirmButton(u));
    await Promise.all(users.map((u, i) => bot.press(tokens[i]!, u)));
    expect(await count(active)).toBe(1);
    const texts = users.map((u) => bot.messages(u).map((m) => m.text).join("\n"));
    expect(texts.filter((t) => t.includes("вы записаны"))).toHaveLength(1);
    expect(texts.filter((t) => t.includes("только что заняли"))).toHaveLength(19);
  });

  it("база сама отклоняет параллельные вставки в обход проверок бота", async () => {
    const repo = new TenantRepo(env.DB, "demo-salon");
    const clients = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => repo.upsertClient(i, null, NOW)));
    const results = await Promise.all(
      clients.map((c, i) =>
        repo.insertBooking(
          // Все интервалы частично пересекаются, начала разные.
          { clientId: c.id, serviceId: 1, staffId: 1, startAt: at(FRI, 15, i * 5), endAt: at(FRI, 16, i * 5), price: 1, currency: "KZT", answers: [] },
          5,
          NOW,
        ),
      ),
    );
    expect(results.filter((r) => r === "ok")).toHaveLength(1);
    expect(results.filter((r) => r === "slot_taken")).toHaveLength(5);
  });

  it("занятое время исчезает из списка, соседнее остаётся", async () => {
    await bot.book(2, 2, at(FRI, 15), 200); // 90 минут: 15:00-16:30
    await bot.press("b:d:1:2:20261225");
    const times = bot.buttons().map((b) => b.text);
    for (const t of ["14:30", "15:00", "15:30", "16:00"]) expect(times).not.toContain(t);
    for (const t of ["14:00", "16:30"]) expect(times).toContain(t);
  });

  it("учитывает отсутствие сотрудника, даже если оно добавлено после предложения", async () => {
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    await env.DB.prepare("INSERT INTO time_off (business_id, staff_id, start_at, end_at) VALUES ('demo-salon', 1, ?, ?)")
      .bind(at(FRI, 14), at(FRI, 18)).run();
    await bot.press(bot.confirmButton());
    expect(await count(active)).toBe(0);
  });

  it("не даёт клиенту две пересекающиеся записи", async () => {
    await bot.book(1, 1, at(FRI, 15));
    await bot.book(1, 2, at(FRI, 15));
    expect(bot.last().text).toContain("пересекается");
    expect(await count(active)).toBe(1);
  });

  it("повторное нажатие и повторная доставка не создают вторую запись", async () => {
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    const ok = bot.confirmButton();
    await Promise.all([bot.press(ok), bot.press(ok), bot.press(ok)]);
    const update = {
      update_id: 777_777,
      callback_query: { id: "q", data: ok, from: { id: 100, is_bot: false, first_name: "A" }, message: { message_id: 5, chat: { id: 100, type: "private" } } },
    };
    await bot.raw(update);
    const before = bot.sent.length;
    await bot.raw(update);
    expect(bot.sent.length).toBe(before);
    expect(await count(active)).toBe(1);
  });
});

describe("перенос и отмена", () => {
  const bookingId = async () => (await env.DB.prepare(`SELECT id FROM ${active}`).first<{ id: number }>())!.id;

  it("переносит запись после подтверждения и освобождает старое время", async () => {
    await bot.book(1, 1, at(FRI, 15));
    const id = await bookingId();
    await bot.press(`r:t:${id}:${at(FRI, 15, 30)}`); // пересекается со старым временем этой же записи
    expect(bot.last().text).toContain("Перенести запись");
    expect(await count(`${active} AND start_at = ?`, at(FRI, 15))).toBe(1);
    await bot.press(bot.confirmButton());
    expect(await count(`${active} AND id = ? AND start_at = ? AND end_at = ?`, id, at(FRI, 15, 30), at(FRI, 16, 30))).toBe(1);
    expect(await count("bookings")).toBe(1);
  });

  it("если новое время заняли, старая запись сохраняется", async () => {
    await bot.book(1, 1, at(FRI, 15));
    const id = await bookingId();
    await bot.press(`r:t:${id}:${at(FRI, 17)}`);
    const ok = bot.confirmButton();
    await bot.book(1, 1, at(FRI, 17), 200);
    await bot.press(ok);
    expect(bot.messages().map((m) => m.text).join()).toContain("только что заняли");
    expect(await count(`${active} AND id = ? AND start_at = ?`, id, at(FRI, 15))).toBe(1);
  });

  it("отменяет после подтверждения, и время снова свободно", async () => {
    await bot.book(1, 1, at(FRI, 15));
    await bot.press(`c:x:${await bookingId()}`);
    expect(await count(active)).toBe(1);
    await bot.press(bot.confirmButton());
    expect(bot.last().text).toContain("отменена");
    expect(await count(active)).toBe(0);
    await bot.book(1, 1, at(FRI, 15), 200);
    expect(await count(active)).toBe(1);
  });

  it("прошедшую запись нельзя перенести или отменить", async () => {
    await bot.book(1, 1, at(FRI, 15));
    const id = await bookingId();
    bot.now = at(FRI, 15, 1);
    await bot.press(`c:x:${id}`);
    expect(bot.last().text).toContain("нет предстоящих");
  });
});
