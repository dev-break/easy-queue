import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index.ts";
import { effectiveModel } from "../../src/nlu/settings.ts";
import { ModelError } from "../../src/nlu/types.ts";
import { at, Bot, count, env, NOW, reset } from "./helpers.ts";

const ROOT_KEY = "root-key-for-tests-0123456789";
const FRI = "2026-12-25";
const testEnv = { ...env, ADMIN_KEY: ROOT_KEY };

class Admin {
  cookie = "";
  sent: { chat_id: number; text: string }[] = [];
  now = NOW;
  telegramOk = true;

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = { "x-easyqueue-admin": "1" }) {
    const telegramFetch = (async (_: string, init: RequestInit) => {
      if (!this.telegramOk) return Response.json({ ok: false, error_code: 403, description: "Forbidden" }, { status: 403 });
      this.sent.push(JSON.parse(init.body as string));
      return Response.json({ ok: true, result: { message_id: 1 } });
    }) as unknown as typeof fetch;
    const r = await createApp({ now: this.now, telegramFetch }).request(
      `/api${path}`,
      { method, headers: { ...headers, cookie: this.cookie }, ...(body !== undefined && { body: JSON.stringify(body) }) },
      testEnv,
    );
    const set = r.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0]!;
    return { status: r.status, headers: r.headers, body: (await r.json()) as any };
  }
  async login(key: string) {
    const r = await this.call("POST", "/session", { key });
    expect(r.status).toBe(200);
    return this;
  }
}

const service = {
  name_ru: "Консультация", name_kk: "", name_uz: null, name_en: null, duration_min: 30, price: 5000, currency: "KZT", active: true, staff_ids: [1],
};
let root: Admin;
let owner: Admin;
beforeEach(async () => {
  await reset();
  root = await new Admin().login(ROOT_KEY);
  const { body } = await root.call("POST", "/platform/keys", { label: "Салон", business_id: "demo-salon" });
  owner = await new Admin().login(body.key);
});

describe("вход", () => {
  it("без сеанса, с чужим ключом и без своего заголовка запросы отклоняются", async () => {
    const guest = new Admin();
    for (const path of ["/session", "/b/demo-salon/services", "/platform/model", "/platform/keys"]) {
      expect((await guest.call("GET", path)).status, path).toBe(401);
    }
    for (const key of ["", "wrong", `${ROOT_KEY}x`]) expect((await guest.call("POST", "/session", { key })).status).toBe(401);
    expect((await root.call("PUT", "/b/demo-salon/services/1", service, {})).status).toBe(403); // запрос с чужого сайта
  });

  it("куки недоступны скриптам и другим сайтам, ключи хранятся хэшем", async () => {
    const r = await new Admin().call("POST", "/session", { key: ROOT_KEY });
    expect(r.headers.get("set-cookie")).toMatch(/HttpOnly.*SameSite=Strict|SameSite=Strict.*HttpOnly/);
    const { body } = await root.call("POST", "/platform/keys", { label: "x", business_id: null });
    const rows = JSON.stringify((await env.DB.prepare("SELECT * FROM admin_keys").all()).results);
    expect(rows).not.toContain(body.key);
    expect(JSON.stringify((await root.call("GET", "/platform/keys")).body)).not.toContain("key_hash");
  });

  it("короткий ADMIN_KEY не действует", async () => {
    const r = await createApp().request("/api/session", {
      method: "POST", headers: { "x-easyqueue-admin": "1" }, body: JSON.stringify({ key: "admin" }),
    }, { ...env, ADMIN_KEY: "admin" });
    expect(r.status).toBe(401);
  });

  it("отзыв ключа, выход и истечение срока закрывают сеанс", async () => {
    const [key] = (await root.call("GET", "/platform/keys")).body;
    await root.call("DELETE", `/platform/keys/${key.id}`);
    expect((await owner.call("GET", "/session")).status).toBe(401);
    const old = new Admin();
    old.cookie = root.cookie;
    old.now = NOW + 15 * 86_400;
    expect((await old.call("GET", "/session")).status).toBe(401);
    const copy = root.cookie;
    await root.call("DELETE", "/session");
    root.cookie = copy;
    expect((await root.call("GET", "/session")).status).toBe(401);
  });
});

describe("права", () => {
  it("организация видит только себя и не попадает в раздел платформы", async () => {
    expect((await owner.call("GET", "/session")).body).toMatchObject({ platform: false, businesses: [{ id: "demo-salon" }] });
    for (const [method, path, body] of [
      ["GET", "/b/demo-barber/overview"], ["GET", "/b/demo-barber/bookings?from=2026-12-01&to=2026-12-31"],
      ["GET", "/b/demo-barber/services"], ["PUT", "/b/demo-barber/services/4", service], ["GET", "/b/demo-barber/config"],
      ["PUT", "/b/demo-barber/settings", {}], ["GET", "/b/missing/services"],
    ] as const) expect((await owner.call(method, path, body)).status, path).toBe(404);
    for (const [method, path, body] of [
      ["GET", "/platform/model"], ["PUT", "/platform/model", {}], ["POST", "/platform/model/test", { model: "a/b" }],
      ["GET", "/platform/businesses"], ["POST", "/platform/keys", { label: "x", business_id: null }],
    ] as const) expect((await owner.call(method, path, body)).status, path).toBe(403);
  });

  it("чужие id через свой адрес не действуют", async () => {
    expect((await owner.call("PUT", "/b/demo-salon/services/4", service)).status).toBe(404); // услуга demo-barber
    expect((await owner.call("PUT", "/b/demo-salon/staff/3", { name: "X", active: true, service_ids: [], hours: [] })).status).toBe(404);
    expect((await owner.call("POST", "/b/demo-salon/staff/3/time-off", { from: FRI, from_min: 0, to: FRI, to_min: 1440 })).status).toBe(404);
    await owner.call("PUT", "/b/demo-salon/services/1", { ...service, staff_ids: [1, 3] });
    expect(await count("staff_services WHERE service_id = 1")).toBe(1);
    const barber = new Bot("demo-barber", "barber-secret");
    await barber.book(4, 3, at(FRI, 15));
    const { id } = (await env.DB.prepare("SELECT id FROM bookings").first<{ id: number }>())!;
    expect((await owner.call("POST", `/b/demo-salon/bookings/${id}/cancel`)).status).toBe(409);
    expect(await count("bookings WHERE status = 'confirmed'")).toBe(1);
  });

  it("расходы на модель видит только платформа, отключить организацию может только она", async () => {
    expect((await owner.call("GET", "/b/demo-salon/overview")).body.assistant).not.toHaveProperty("cost_micro");
    expect((await root.call("GET", "/b/demo-salon/overview")).body.assistant).toHaveProperty("cost_micro");
    const settings = (await owner.call("GET", "/b/demo-salon/settings")).body;
    expect((await owner.call("PUT", "/b/demo-salon/settings", { ...settings, active: false })).status).toBe(200);
    expect(await count("businesses WHERE id = 'demo-salon' AND active = 1")).toBe(1);
  });
});

describe("справочники", () => {
  it("изменения сразу видит бот", async () => {
    await owner.call("PUT", "/b/demo-salon/services/1", { ...service, name_ru: "Стрижка новая", price: 8000 });
    const created = await owner.call("POST", "/b/demo-salon/services", service);
    expect(created.status).toBe(201);
    const bot = new Bot();
    await bot.press("m:svc");
    expect(bot.last().text).toContain("Стрижка новая\n8\u00a0000\u00a0₸ · 30 мин");
    expect(bot.last().text).toContain("Консультация");
  });

  it("новый сотрудник, график и отсутствие влияют на свободное время", async () => {
    const hours = [{ weekday: 5, start_min: 600, end_min: 720 }];
    await owner.call("POST", "/b/demo-salon/staff", { name: "Новый", active: true, service_ids: [2], hours });
    const id = (await env.DB.prepare("SELECT MAX(id) AS id FROM staff").first<{ id: number }>())!.id;
    const bot = new Bot();
    const times = async () => {
      await bot.press(`b:d:2:${id}:20261225`);
      return bot.buttons().map((b) => b.text).filter((t) => /^\d\d:\d\d$/.test(t));
    };
    expect(await times()).toEqual(["10:00", "10:30"]);
    await bot.book(2, id, at(FRI, 10));
    const off = await owner.call("POST", `/b/demo-salon/staff/${id}/time-off`, { from: FRI, from_min: 0, to: FRI, to_min: 1440 });
    expect(off.body.affected).toBe(1);
    expect(await times()).toEqual([]);
  });

  it("неверные данные отклоняются с указанием поля", async () => {
    const bad = await owner.call("POST", "/b/demo-salon/services", { ...service, name_ru: " ", price: -1, duration_min: null });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.fields).sort()).toEqual(["duration_min", "name_ru", "price"]);
    const overlap = [{ weekday: 1, start_min: 600, end_min: 800 }, { weekday: 1, start_min: 700, end_min: 900 }];
    expect((await owner.call("POST", "/b/demo-salon/staff", { name: "X", active: true, service_ids: [], hours: overlap })).status).toBe(400);
    const settings = (await owner.call("GET", "/b/demo-salon/settings")).body;
    expect((await owner.call("PUT", "/b/demo-salon/settings", { ...settings, timezone: "Mars/Base" })).body.fields).toHaveProperty("timezone");
  });
});

describe("записи и аналитика", () => {
  it("отмена из админки освобождает время и сообщает клиенту на его языке", async () => {
    const bot = new Bot();
    await bot.press("l:en");
    await bot.book(1, 1, at(FRI, 15));
    const [booking] = (await owner.call("GET", `/b/demo-salon/bookings?from=${FRI}&to=${FRI}`)).body;
    expect(booking).toMatchObject({ service: "Стрижка", staff: "Айгуль", status: "confirmed" });
    expect((await owner.call("POST", `/b/demo-salon/bookings/${booking.id}/cancel`)).body).toEqual({ notified: true });
    expect(owner.sent[0]).toMatchObject({ chat_id: 100 });
    expect(owner.sent[0]!.text).toContain("we had to cancel your booking");
    expect((await owner.call("POST", `/b/demo-salon/bookings/${booking.id}/cancel`)).status).toBe(409);
    await bot.book(1, 1, at(FRI, 15), 101);
    owner.telegramOk = false;
    const again = (await owner.call("GET", `/b/demo-salon/bookings?from=${FRI}&to=${FRI}`)).body.at(-1);
    expect((await owner.call("POST", `/b/demo-salon/bookings/${again.id}/cancel`)).body).toEqual({ notified: false });
  });

  it("считает записи, сообщения и расходы", async () => {
    const bot = new Bot();
    await bot.book(1, 1, at(FRI, 15));
    await bot.text("привет", 100, { intent: "greeting" });
    bot.model = null;
    await bot.text("хочу записаться");
    const { body } = await root.call("GET", "/b/demo-salon/overview?days=7");
    expect(body.totals).toMatchObject({ created: 1, cancelled: 0, upcoming: 1 });
    expect(body.days).toHaveLength(7);
    expect(body.days.at(-1)).toEqual({ day: "2026-12-24", confirmed: 1, cancelled: 0, model: 1, fallback: 1 });
    expect(body.assistant).toMatchObject({ model: 1, fallback: 1, cost_micro: 5, tokens: 110 });
    expect(body.services).toEqual([{ name: "Стрижка", n: 1 }]);
  });
});

describe("платформа", () => {
  it("настройки модели применяются и сбрасывают отметку о сбое", async () => {
    await env.KV.put("llm:down:platform", "1");
    const { body } = await root.call("GET", "/platform/model");
    expect(JSON.stringify(body)).not.toContain("shared-llm-key");
    const saved = await root.call("PUT", "/platform/model", { ...body.settings, limitPerClient: 1 });
    expect(saved.status).toBe(200);
    expect(await env.KV.get("llm:down:platform")).toBeNull();
    const bot = new Bot();
    await bot.text("привет", 100, { intent: "greeting" });
    await bot.text("привет", 100, { intent: "greeting" });
    expect(bot.requests).toHaveLength(1);
    expect((await root.call("PUT", "/platform/model", { ...body.settings, model: "x y" })).status).toBe(400);
  });

  it("создаёт организацию и не даёт занять чужой адрес", async () => {
    const input = { id: "my-clinic", name: "Клиника", timezone: "Asia/Tashkent", default_locale: "uz" };
    expect((await root.call("POST", "/platform/businesses", input)).status).toBe(201);
    expect((await root.call("POST", "/platform/businesses", input)).status).toBe(409);
    expect((await root.call("GET", "/b/my-clinic/services")).body).toEqual([]);
  });
});

describe("процедура записи организации", () => {
  const defaults = {
    description: "", staffChoice: "ask", allowReschedule: true, allowCancel: true, changeLeadMin: 0, questions: [], texts: {},
  };
  const configure = async (patch: object) => {
    const r = await owner.call("PUT", "/b/demo-salon/config", { ...defaults, ...patch });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  };
  const questions = [
    { id: "phone", type: "phone", required: true, text: { ru: "Ваш телефон?", en: "Your phone number?" } },
    { id: "note", type: "text", required: false, text: { ru: "Пожелания?" } },
  ];

  it("бот задаёт вопросы до подтверждения, ответы видны в админке и не уходят модели", async () => {
    await configure({ questions });
    const bot = new Bot();
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    expect(bot.last().text).toContain("Ваш телефон?");
    // Номер просим кнопкой Telegram; обязательный вопрос нельзя пропустить.
    expect(bot.last().reply_markup!.keyboard).toEqual([
      [{ text: "📱 Поделиться номером", request_contact: true, style: "primary" }], [{ text: "☰ Меню" }],
    ]);
    await bot.press("q");
    expect(bot.last().text).toContain("Ваш телефон?");
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    await bot.text("не скажу");
    expect(bot.last().text).toContain("ошибка");
    await bot.text("+7 (701) 123-45-67");
    expect(bot.last().text).toContain("Пожелания?");
    await bot.press("q");
    expect(bot.last().text).toContain("Ваш телефон? +7 (701) 123-45-67");
    expect(await count("bookings")).toBe(0);
    await bot.press(bot.confirmButton());
    expect(bot.requests).toHaveLength(0);
    const [booking] = (await owner.call("GET", `/b/demo-salon/bookings?from=${FRI}&to=${FRI}`)).body;
    expect(booking.answers).toEqual([{ question: "Ваш телефон?", answer: "+7 (701) 123-45-67" }]);
  });

  it("вопрос задаётся на языке клиента, а кнопка меню отменяет ожидание ответа", async () => {
    await configure({ questions });
    const bot = new Bot();
    await bot.press("l:en");
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    expect(bot.last().text).toContain("Your phone number?");
    await bot.text("+7 701 123 45 67");
    await bot.press("q");
    expect(bot.last().text).toContain("Your phone number? +7 701 123 45 67");
    expect(bot.last().text).not.toContain("Ваш телефон");
    await bot.press(`b:x:1:1`);
    await bot.press("m:menu");
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    await bot.press("m:my");
    await bot.text("hello", 100, { intent: "greeting", language: "en" });
    expect(bot.requests).toHaveLength(1);
  });

  it("запрещает клиенту поздние изменения, даже если подтверждение уже показано", async () => {
    const bot = new Bot();
    await bot.book(1, 1, at(FRI, 15));
    const { id } = (await env.DB.prepare("SELECT id FROM bookings").first<{ id: number }>())!;
    await bot.press(`c:x:${id}`);
    const ok = bot.confirmButton();
    await env.KV.delete("business:demo-salon");
    await configure({ changeLeadMin: 2880 });
    await bot.press(ok);
    expect(bot.last().text).toContain("нельзя изменить через бота");
    await bot.press(`r:t:${id}:${at(FRI, 17)}`);
    expect(bot.last().text).toContain("нельзя изменить через бота");
    await bot.press("m:my");
    expect(bot.buttons().some((b) => /^[rc]:/.test(b.callback_data))).toBe(false);
    expect(await count("bookings WHERE status = 'confirmed' AND start_at = ?", at(FRI, 15))).toBe(1);
  });

  it("свои тексты действуют только на своём языке, специалист назначается автоматически", async () => {
    await configure({
      staffChoice: "auto", description: "Стоматология",
      texts: { created: { ru: "Ждём вас! Возьмите паспорт." }, hello: { ru: "Клиника {name} на связи." } },
    });
    const bot = new Bot();
    await bot.press("l:ru");
    expect(bot.last().text).toBe("Клиника Салон «Демо» на связи.");
    await bot.press("b:s:1");
    expect(bot.last().text).toContain("Выберите день");
    await bot.book(1, 0, at(FRI, 15));
    expect(bot.last().text).toContain("Возьмите паспорт");
    await bot.press("l:kk", 101);
    expect(bot.last(101).text).toContain("Сәлеметсіз бе"); // казахской замены нет: стандартный казахский, а не русский
    await bot.text("привет", 100, { intent: "greeting" });
    expect(bot.requests[0]!.business).toEqual({ name: "Салон «Демо»", description: "Стоматология" });
  });

  it("вопрос без русского текста не сохраняется", async () => {
    const r = await owner.call("PUT", "/b/demo-salon/config", { ...defaults, questions: [{ ...questions[0], text: { en: "Phone?" } }] });
    expect(r.status).toBe(400);
    expect(r.body.fields).toHaveProperty("questions.0.text");
  });
});

describe("агрегатор ботов", () => {
  /** Telegram, который знает несколько ботов и запоминает вебхуки. */
  function fakeTelegram() {
    const bots: Record<string, { id: number; username: string }> = {
      "500:NEW-TOKEN": { id: 500, username: "clinic_bot" }, "600:OTHER-TOKEN": { id: 600, username: "tutor_bot" },
    };
    const calls: { token: string; method: string; body: any }[] = [];
    let refuseWebhook = false;
    const doFetch = (async (url: string | URL, init: RequestInit) => {
      const [, token, method] = /\/bot([^/]+)\/(\w+)$/.exec(String(url))!;
      calls.push({ token: token!, method: method!, body: JSON.parse((init.body as string) || "{}") });
      const bot = bots[token!];
      if (!bot) return Response.json({ ok: false, error_code: 401, description: "Unauthorized" }, { status: 401 });
      if (method === "getMe") return Response.json({ ok: true, result: { ...bot, is_bot: true, first_name: "B" } });
      if (method === "setWebhook" && refuseWebhook) {
        return Response.json({ ok: false, error_code: 400, description: "Bad Request: bad webhook: An HTTPS URL must be provided" }, { status: 400 });
      }
      return Response.json({ ok: true, result: method === "sendMessage" ? { message_id: 1 } : true });
    }) as unknown as typeof fetch;
    return { calls, doFetch, refuse: () => (refuseWebhook = true) };
  }
  const request = async (cookie: string, doFetch: typeof fetch, method: string, path: string, body?: unknown) => {
    const deferred: Promise<unknown>[] = [];
    const app = createApp({ now: NOW, model: null, telegramFetch: doFetch, defer: (w) => deferred.push(w) });
    const r = await app.request(`https://bots.example/api${path}`, {
      method, headers: { "x-easyqueue-admin": "1", cookie }, ...(body !== undefined && { body: JSON.stringify(body) }),
    }, testEnv);
    await Promise.all(deferred);
    return { status: r.status, body: (await r.json()) as any };
  };

  it("токен из админки подключает бота: вебхук ставится сам, токен хранится зашифрованным", async () => {
    const tg = fakeTelegram();
    await root.call("POST", "/platform/businesses", { id: "clinic", name: "Клиника", timezone: "Asia/Almaty", default_locale: "ru" });
    const r = await request(root.cookie, tg.doFetch, "PUT", "/b/clinic/bot", { token: "500:NEW-TOKEN" });
    expect(r).toMatchObject({ status: 200, body: { username: "clinic_bot" } });
    const hook = tg.calls.find((c) => c.method === "setWebhook")!.body;
    expect(hook.url).toBe("https://bots.example/telegram/clinic");

    const stored = JSON.stringify((await env.DB.prepare("SELECT * FROM secrets").all()).results);
    for (const plain of ["NEW-TOKEN", hook.secret_token, "shared-llm-key"]) expect(stored).not.toContain(plain);

    // Сообщение с выданным секретом доходит и обрабатывается именно этим ботом.
    const update = (secret: string) => createApp({ now: NOW, model: null, telegramFetch: tg.doFetch }).request("/telegram/clinic", {
      method: "POST", headers: { "x-telegram-bot-api-secret-token": secret },
      body: JSON.stringify({ update_id: 1, message: { message_id: 1, date: 1, chat: { id: 9, type: "private", first_name: "A" }, from: { id: 9, is_bot: false, first_name: "A" }, text: "привет" } }),
    }, testEnv);
    expect((await update("salon-secret")).status).toBe(403);
    expect((await update(hook.secret_token)).status).toBe(200);
    expect(tg.calls.filter((c) => c.method === "sendMessage").map((c) => c.token)).toEqual(["500:NEW-TOKEN"]);
  });

  it("один бот не подключается к двум организациям, неверный токен и адрес не сохраняются", async () => {
    const tg = fakeTelegram();
    await request(root.cookie, tg.doFetch, "PUT", "/b/demo-barber/bot", { token: "500:NEW-TOKEN" });
    const taken = await request(owner.cookie, tg.doFetch, "PUT", "/b/demo-salon/bot", { token: "500:NEW-TOKEN" });
    expect(taken).toMatchObject({ status: 409, body: { error: expect.stringContaining("другой организации") } });
    expect((await request(owner.cookie, tg.doFetch, "PUT", "/b/demo-salon/bot", { token: "700:WRONG-TOKEN" })).body.error).toContain("не принял токен");
    expect((await request(owner.cookie, tg.doFetch, "PUT", "/b/demo-salon/bot", { token: "мусор" })).status).toBe(400);
    tg.refuse();
    expect((await request(owner.cookie, tg.doFetch, "PUT", "/b/demo-salon/bot", { token: "600:OTHER-TOKEN" })).body.error).toContain("https");
    expect((await new Bot().text("привет", 100, { intent: "greeting" })).status).toBe(200); // прежний бот продолжает работать
    expect((await request(owner.cookie, tg.doFetch, "PUT", "/b/demo-barber/bot", { token: "600:OTHER-TOKEN" })).status).toBe(404);
  });

  it("отключение бота закрывает вебхук, данные организации остаются", async () => {
    const tg = fakeTelegram();
    await request(owner.cookie, tg.doFetch, "DELETE", "/b/demo-salon/bot");
    expect(tg.calls.map((c) => c.method)).toEqual(["deleteWebhook"]);
    expect((await new Bot().text("привет")).status).toBe(403);
    expect(await count("services WHERE business_id = 'demo-salon'")).toBe(3);
  });

  it("шифротекст нельзя переставить другой организации", async () => {
    await env.DB.prepare(
      "UPDATE secrets SET ciphertext = (SELECT ciphertext FROM secrets WHERE scope = 'demo-salon' AND name = 'webhook_secret') WHERE scope = 'demo-barber' AND name = 'webhook_secret'",
    ).run();
    await expect(new Bot("demo-barber", "salon-secret").text("привет").then((r) => r.status)).resolves.not.toBe(200);
  });

  it("свой ключ организации важнее общего, модель выбирает она сама", async () => {
    expect(await effectiveModel(testEnv, "demo-salon")).toMatchObject({ apiKey: "shared-llm-key", ownKey: false });
    await owner.call("PUT", "/b/demo-salon/model", { model: "vendor/own-model" });
    expect((await effectiveModel(testEnv, "demo-salon")).settings.model).toBe(env.LLM_MODEL); // без своего ключа действует общая модель
    expect((await owner.call("POST", "/b/demo-salon/model/test", { model: "a/b" })).status).toBe(409); // проверка не тратит общий ключ
    await owner.call("PUT", "/b/demo-salon/api-key", { key: "own-key-1234" });
    expect(await effectiveModel(testEnv, "demo-salon")).toMatchObject({ apiKey: "own-key-1234", ownKey: true, settings: { model: "vendor/own-model" } });
    expect(await effectiveModel(testEnv, "demo-barber")).toMatchObject({ apiKey: "shared-llm-key", ownKey: false });
    const shown = JSON.stringify((await request(owner.cookie, fakeTelegram().doFetch, "GET", "/b/demo-salon/connections")).body);
    expect(shown).toContain("1234");
    expect(JSON.parse(shown)).toMatchObject({ model_ready: true, api_key_hint: "1234" });
    for (const secret of ["own-key", "shared-llm-key", "1:SALON"]) expect(shown).not.toContain(secret);
    await owner.call("DELETE", "/b/demo-salon/api-key");
    expect(await effectiveModel(testEnv, "demo-salon")).toMatchObject({ apiKey: "shared-llm-key" });
  });

  it("сбой своего ключа не отключает модель остальным, расходы считаются отдельно", async () => {
    await owner.call("PUT", "/b/demo-salon/api-key", { key: "own-key-1234" });
    const salon = new Bot();
    await salon.text("привет", 100, { intent: "greeting" });
    expect(await env.DB.prepare("SELECT cost_micro, own_cost_micro FROM llm_usage WHERE client_id = 0").first()).toEqual({ cost_micro: 0, own_cost_micro: 5 });
    for (let i = 1; i <= 3; i++) await salon.text("запись", 100 + i, new ModelError("outage", "http_401"));
    expect(await env.KV.get("llm:down:demo-salon")).toBe("1");
    const barber = new Bot("demo-barber", "barber-secret");
    await barber.text("salom", 100, { intent: "greeting", language: "uz" });
    expect(barber.requests).toHaveLength(1);
  });

  it("группа операторов подключается одноразовым кодом", async () => {
    const { body } = await owner.call("POST", "/b/demo-salon/operators/code");
    let id = 500_000;
    const inGroup = (bot: Bot, chat: number, code: string) => bot.raw({
      update_id: id++,
      message: {
        message_id: 1, date: 1, chat: { id: chat, type: "group", title: "G" }, from: { id: 7, is_bot: false, first_name: "O" },
        text: `/operators ${code}`, entities: [{ type: "bot_command", offset: 0, length: 10 }],
      },
    });
    const salon = new Bot();
    const chat = () => env.DB.prepare("SELECT operator_chat_id AS c FROM businesses WHERE id = 'demo-salon'").first("c");
    await inGroup(new Bot("demo-barber", "barber-secret"), -1, body.code);
    await inGroup(salon, -2, "wrong");
    expect(await chat()).toBeNull();
    await inGroup(salon, -3, body.code);
    expect(await chat()).toBe(-3);
    await inGroup(salon, -4, body.code);
    expect(await chat()).toBe(-3);
  });
});
