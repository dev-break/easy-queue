import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index.ts";
import { isSafe } from "../../src/nlu/greeting.ts";
import { safePhrase } from "../../src/nlu/normalize.ts";
import { ModelError } from "../../src/nlu/types.ts";
import { at, Bot, count, env, NOW, reset } from "./helpers.ts";

const FRI = "2026-12-25";
let bot: Bot;
beforeEach(async () => {
  await reset();
  bot = new Bot();
});
const configure = async (config: object) => {
  await env.DB.prepare("UPDATE businesses SET config = ? WHERE id = 'demo-salon'").bind(JSON.stringify(config)).run();
  await env.KV.delete("business:demo-salon");
};
const phone = { id: "phone", type: "phone", required: false, text: { ru: "Ваш телефон?" } };

describe("чистая переписка", () => {
  const visible = () => {
    const ids = bot.sent.filter((s) => s.method === "sendMessage" && s.body.chat_id === 100).map((s) => s.id);
    return ids.filter((id) => !bot.deleted.includes(id));
  };

  it("на экране остаётся одно текущее сообщение бота и итоги записей", async () => {
    await bot.text("хочу записаться", 100, { intent: "book" });
    await bot.text("стрижка", 100, { intent: "book", service_id: 1, date: FRI });
    await bot.text("в 15", 100, { intent: "book", time: "15:00" });
    expect(visible()).toHaveLength(1);
    await bot.text("да");
    expect(bot.last().text).toContain("🎉 Вы записаны!");
    const receipt = visible();
    expect(receipt).toHaveLength(1);
    await bot.text("привет", 100, { intent: "greeting" });
    await bot.text("цены", 100, { intent: "services" });
    expect(visible()).toHaveLength(2);
    expect(visible()[0]).toBe(receipt[0]); // «Вы записаны» никуда не делось
  });

  it("кнопка под итогом открывает новое сообщение, а не затирает итог", async () => {
    await bot.book(1, 1, at(FRI, 15));
    const receipt = bot.sent.at(-1)!;
    expect(bot.calls.findLast((c) => c.method === "sendMessage")!.body.message_effect_id).toBeDefined();
    await bot.press("m:my");
    expect(bot.sent.at(-1)!.method).toBe("sendMessage");
    expect(bot.deleted).not.toContain(receipt.id);
  });

  it("кнопка под текущим экраном меняет его на месте", async () => {
    await bot.text("меню", 100, { intent: "greeting" });
    await bot.press("m:menu");
    expect(bot.sent.at(-1)!.method).toBe("editMessageText");
    expect(bot.deleted).toEqual([]);
  });

  it("ответы оператора не удаляются", async () => {
    await env.DB.prepare("UPDATE businesses SET operator_chat_id = -500 WHERE id = 'demo-salon'").run();
    await bot.text("жалоба", 100, { intent: "operator" });
    const { message_id } = (await env.DB.prepare("SELECT message_id FROM operator_messages").first<{ message_id: number }>())!;
    await bot.raw({
      update_id: 990_001,
      message: { message_id: 9, chat: { id: -500, type: "group" }, from: { id: 7, is_bot: false, first_name: "О" }, text: "Перезвоним", reply_to_message: { message_id } },
    });
    const answer = bot.sent.at(-1)!.id;
    await bot.text("спасибо");
    expect(bot.calls.at(-1)).toMatchObject({ method: "setMessageReaction", body: { reaction: [{ type: "emoji", emoji: "👀" }] } });
    await bot.press("m:bot");
    expect(bot.deleted).not.toContain(answer);
  });
});

describe("оформление", () => {
  it("имена и названия не ломают разметку", async () => {
    await env.DB.prepare("UPDATE services SET name_ru = 'Мойка <b>&</b> воск' WHERE id = 1").run();
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    const raw = bot.calls.findLast((c) => c.method === "sendMessage")!.body;
    expect(raw.parse_mode).toBe("HTML");
    expect(raw.text).toContain("<b>Мойка &lt;b&gt;&amp;&lt;/b&gt; воск</b>");
    expect(bot.last().text).toContain("Мойка <b>&</b> воск");
  });

  it("подтверждение зелёное, отмена красная, есть выбор другого времени", async () => {
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    expect(bot.buttons().map((b) => [b.text, b.style])).toEqual([
      ["✅ Подтвердить", "success"], ["🕒 Другое время", undefined], ["Не надо", undefined],
    ]);
    await bot.press(bot.buttons()[1]!.callback_data);
    expect(bot.last().text).toContain("Свободное время, пятница, 25 декабря");
    await bot.book(1, 1, at(FRI, 15));
    const { id } = (await env.DB.prepare("SELECT id FROM bookings").first<{ id: number }>())!;
    await bot.press(`c:x:${id}`);
    expect(bot.buttons()[0]).toMatchObject({ text: "Да, отменить", style: "danger" });
  });

  it("ближайшие дни названы словами, адрес открывается на карте, телефон копируется", async () => {
    await bot.press("b:x:1:1");
    expect(bot.buttons().slice(0, 3).map((b) => b.text)).toEqual(["Сегодня", "Завтра", "сб 26.12"]);
    await bot.press("m:info");
    const markup = JSON.stringify(bot.last().reply_markup);
    expect(markup).toContain("https://www.google.com/maps/search/?api=1&query=");
    expect(markup).toContain('"copy_text":{"text":"+7 700 000 00 00"}');
  });
});

describe("приветствие", () => {
  const start = (user: number, language_code?: string) => bot.raw({
    update_id: 880_000 + user,
    message: {
      message_id: 1, chat: { id: user, type: "private" }, text: "/start", entities: [{ type: "bot_command", offset: 0, length: 6 }],
      from: { id: user, is_bot: false, first_name: "Аня", ...(language_code && { language_code }) },
    },
  });

  it("язык берётся из Telegram, спрашиваем только незнакомый", async () => {
    await start(301, "kk");
    expect(bot.last(301).text).toContain("Сәлеметсіз бе, Аня!");
    expect(bot.buttons(301).map((b) => b.text)).toEqual(["☰ Мәзір", "🌐 Тіл"]);
    await start(302, "en-GB");
    expect(bot.last(302).text).toContain("Hello, Аня!");
    for (const [user, code] of [[303, "de"], [304, undefined]] as const) {
      await start(user, code);
      expect(bot.last(user).text).toContain("Выберите язык");
    }
    // Выбранный вручную язык важнее языка приложения.
    await bot.press("l:uz", 301);
    await start(301, "kk");
    expect(bot.last(301).text).toContain("Assalomu alaykum");
    expect(bot.buttons(301).map((b) => b.text)).toEqual(["☰ Menyu"]);
  });

  it("после выбора языка бот здоровается по имени текстом от модели и почти без кнопок", async () => {
    await bot.press("l:ru");
    expect(bot.last().text).toBe("👋 Здравствуйте, Секретное Имя!\n\nЭто салон красоты. Напишите, например: «Хочу стрижку к Айгуль».");
    expect(bot.buttons().map((b) => b.text)).toEqual(["☰ Меню"]);
    expect(bot.greetings).toHaveLength(1);
    expect(bot.greetings[0]).toMatchObject({ name: "Салон «Демо»", description: null, services: [{ ru: "Стрижка", kk: "Шаш қию", en: "Haircut" }, {}, {}] });
  });

  it("пишется один раз для всех и обновляется в фоне, когда меняются услуги", async () => {
    await bot.press("l:ru");
    await bot.press("l:kk", 101);
    expect(bot.last(101).text).toContain("Сәлеметсіз бе, Секретное Имя!\n\nБұл сұлулық салоны");
    expect(bot.greetings).toHaveLength(1);
    await env.DB.prepare("UPDATE services SET name_ru = 'Укладка' WHERE id = 1").run();
    await bot.press("l:ru", 102);
    await Promise.all(bot.deferred);
    expect(bot.greetings).toHaveLength(2);
    expect(await count("llm_usage WHERE client_id = 0 AND cost_micro = 14")).toBe(1);
  });

  it("выдуманные цифры и сбой модели: остаётся стандартный текст с услугами организации", async () => {
    const invented = "Стрижка всего за 1000 тенге, звоните прямо сейчас и приходите!";
    bot.greeting = { ru: invented, kk: invented, uz: invented, en: invented };
    await bot.press("l:ru");
    expect(bot.last().text).toContain("Просто напишите, что вам нужно");
    expect(bot.last().text).toContain("📋 Стрижка, Маникюр, Окрашивание");
    expect(bot.last().text).not.toContain("1000");
    await bot.press("l:ru", 101);
    expect(bot.greetings).toHaveLength(1); // после неудачи клиентов не заставляем ждать снова
const source = { name: "Салон 24", description: null, services: [{ ru: "Уход Keune" }] };
    expect(isSafe("Салон 24 ждёт вас, просто напишите, что нужно: уход Keune.", "ru", source)).toBe(true);
    expect(isSafe("Пишите на www.example.com, мы всё расскажем и покажем.", "ru", source)).toBe(false);
    expect(isSafe("Нужна диагностика, машина stuk стучит на ходу, приезжайте.", "ru", source)).toBe(false);
    expect(isSafe("Здесь можно записаться на уход, просто напишите нам.", "kk", source)).toBe(false);
  });

  it("свой текст организации важнее, а без модели сразу видны все кнопки", async () => {
    bot.model = null;
    await bot.press("l:ru");
    expect(bot.buttons().length).toBeGreaterThan(4);
    await configure({ texts: { hello: { ru: "Рады видеть вас в {name}!" } } });
    bot = new Bot();
    await bot.press("l:ru", 101);
    expect(bot.last(101).text).toBe("Рады видеть вас в Салон «Демо»!");
    expect(bot.greetings).toHaveLength(0);
  });

  it("админка показывает и переписывает приветствие, описание бота обновляется", async () => {
    const calls: { method: string; body: any }[] = [];
    const telegramFetch = (async (url: string | URL, init: RequestInit) => {
      calls.push({ method: String(url).split("/").at(-1)!, body: JSON.parse(init.body as string) });
      return Response.json({ ok: true, result: true });
    }) as unknown as typeof fetch;
    const deferred: Promise<unknown>[] = [];
    const app = createApp({ now: NOW, model: bot.model, telegramFetch, defer: (w) => deferred.push(w) });
    const e = { ...env, ADMIN_KEY: "root-key-for-tests-0123456789" };
    let cookie = "";
    const api = async (method: string, path: string, body?: object) => {
      const r = await app.request(`/api${path}`, { method, headers: { "x-easyqueue-admin": "1", cookie }, ...(body && { body: JSON.stringify(body) }) }, e);
      cookie ||= r.headers.get("set-cookie")?.split(";")[0] ?? "";
      return { status: r.status, body: (await r.json()) as any };
    };
    await api("POST", "/session", { key: e.ADMIN_KEY });
    expect((await api("GET", "/b/demo-salon/greeting")).body).toEqual({ texts: null, stale: true });
    expect((await api("POST", "/b/demo-salon/greeting")).body.texts.en).toContain("beauty salon");
    await Promise.all(deferred);
    expect(calls.filter((c) => c.method === "setMyDescription").map((c) => c.body.language_code)).toEqual([undefined, "ru", "kk", "uz", "en"]);
    expect((await api("GET", "/b/demo-salon/greeting")).body.stale).toBe(false);
    for (let i = 0; i < 19; i++) await api("POST", "/b/demo-salon/greeting");
    expect((await api("POST", "/b/demo-salon/greeting")).status).toBe(429);
  });
});

describe("живая фраза и статус", () => {
  it("фраза модели стоит над ответом один раз", async () => {
    await bot.text("хочу постричься", 100, { intent: "book", service_id: 1, date: FRI, reply: "Отлично, подберём время для стрижки." });
    expect(bot.last().text).toMatch(/^Отлично, подберём время для стрижки\.\n\n🕒 Свободное время/);
    await bot.press("m:menu");
    expect(bot.last().text).not.toContain("Отлично");
  });

  it("обещания, цифры и вопросы от модели не показываются", () => {
    for (const bad of [
      "Вы записаны, я всё забронировал!", "В пятницу в 15:00 свободно.", "Стрижка стоит 5000.", "Сізді жаздым, келіңіз.",
      "Your visit is booked.", "Смотрите www.site.kz", "Какой день вам удобен?", "Я перенесла вашу запись.", "x".repeat(200), " ",
    ]) expect(safePhrase(bad, /[әіқ]/.test(bad) ? "kk" : /[а-я]/.test(bad) ? "ru" : "en"), bad).toBeNull();
    for (const [locale, good] of [
      ["ru", "Отлично, подберём время для стрижки."], ["ru", "Сейчас перенесём на другой день."],
      ["kk", "Жақсы, уақыт таңдайық."], ["uz", "Yaxshi, vaqt tanlaymiz."], ["en", "Of course, let's find another day."],
    ] as const) expect(safePhrase(good, locale), good).toBe(good);
    // Ответ не на том языке.
    expect(safePhrase("Сейчас расскажу про окрашивание волос.", "uz")).toBeNull();
    expect(safePhrase("Хорошо, поменяем услугу.", "kk")).toBeNull();
    expect(safePhrase("Жақсы, уақыт таңдайық.", "ru")).toBeNull();
  });

  it("пока модель думает, виден статус; он не приходит после ответа, а при быстром ответе не мелькает", async () => {
    await bot.text("привет", 100, { intent: "greeting" });
    expect(bot.calls.some((c) => c.method === "sendRichMessageDraft")).toBe(false);
    const quick = bot.model!;
    bot.model = { ...quick, understand: async (r) => { await new Promise((f) => setTimeout(f, 700)); return quick.understand(r); } };
    await bot.text("Сәлеметсіз бе, жазылғым келеді");
    const methods = bot.calls.map((c) => c.method);
    const draft = bot.calls.findLast((c) => c.method === "sendRichMessageDraft")!;
    expect(draft.body.rich_message.html).toBe("<tg-thinking>Хабарламаны оқып жатырмын…</tg-thinking>");
    expect(methods.lastIndexOf("sendRichMessageDraft")).toBeLessThan(methods.lastIndexOf("sendMessage"));
  });

  it("сбой модели после статуса не мешает ответить", async () => {
    bot.model = { ...bot.model!, understand: async () => { await new Promise((f) => setTimeout(f, 600)); throw new ModelError("outage", "timeout"); } };
    await bot.text("хочу записаться");
    expect(bot.last().text).toContain("Выберите услугу");
  });
});

describe("номер телефона", () => {
  beforeEach(() => configure({ questions: [phone] }));

  it("контакт из Telegram принимается, кнопки под полем ввода убираются", async () => {
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    expect(bot.last().reply_markup!.keyboard!.flat().map((b) => b.text)).toEqual(["📱 Поделиться номером", "Пропустить", "☰ Меню"]);
    await bot.contact("77011234567");
    expect(bot.last().text).toContain("Ваш телефон? +77011234567");
    const hide = bot.calls.find((c) => c.body.reply_markup?.remove_keyboard)!;
    expect(hide).toBeDefined();
    expect(bot.deleted.length).toBeGreaterThanOrEqual(2); // вопрос и служебное сообщение
    await bot.press(bot.confirmButton());
    expect(await env.DB.prepare("SELECT answers FROM bookings").first("answers")).toContain("+77011234567");
    expect(bot.requests).toHaveLength(0);
  });

  it("номер можно написать, пропустить или уйти в меню", async () => {
    await bot.press(`b:t:1:1:${at(FRI, 15)}`);
    await bot.text("не скажу");
    expect(bot.last().text).toContain("ошибка");
    expect(bot.last().reply_markup!.keyboard).toBeDefined();
    await bot.text("Пропустить");
    bot.confirmButton();
    await bot.press(`b:t:1:1:${at(FRI, 15)}`, 101);
    await bot.text("☰ Меню", 101);
    expect(bot.buttons(101).length).toBeGreaterThan(4);
    expect(bot.requests).toHaveLength(0);
  });

  it("контакт без вопроса не сохраняется и не уходит модели", async () => {
    await bot.contact("77011234567");
    expect(bot.last().text).toContain("Я понимаю только текст");
    expect(bot.requests).toHaveLength(0);
  });
});
