import { beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "../../src/bot/texts.ts";
import { OpenAiCompatibleModel } from "../../src/nlu/openai-compatible.ts";
import { redact } from "../../src/nlu/redact.ts";
import { detectLanguage, understandByRules } from "../../src/nlu/rules.ts";
import { ModelError, type NluRequest } from "../../src/nlu/types.ts";
import { at, Bot, count, env, NOW, reset, said } from "./helpers.ts";

const FRI = "2026-12-25";
const active = "bookings WHERE status = 'confirmed'";
let bot: Bot;
beforeEach(async () => {
  await reset();
  bot = new Bot();
});

describe("диалог с моделью", () => {
  it("полный запрос сразу приводит к подтверждению, но не к записи", async () => {
    await bot.text("запишите на стрижку завтра в 15", 100, { intent: "book", service_id: 1, date: FRI, time: "15:00" });
    expect(bot.last().text).toContain("пятница, 25 декабря\n🕒 15:00–16:00");
    expect(await count(active)).toBe(0);
    await bot.text("да");
    expect(bot.requests).toHaveLength(1); // «да» обрабатывает сервер, а не модель
    expect(await count(active)).toBe(1);
  });

  it("собирает запрос по частям", async () => {
    await bot.text("хочу завтра после обеда", 100, { intent: "book", date: FRI, time_from: "14:00" });
    expect(bot.last().text).toContain("Выберите услугу");
    await bot.text("маникюр", 100, { intent: "book", service_id: 2 });
    expect(bot.requests[1]!.draft).toMatchObject({ intent: "book", date: FRI });
    const times = bot.buttons().map((b) => b.text).filter((t) => t.includes(":"));
    expect(times[0]).toBe("14:00");
    await bot.text("в 16", 100, { intent: "book", time: "16:00" });
    expect(bot.last().text).toContain("16:00");
    bot.confirmButton();
  });

  it("выбор услуги кнопкой не теряет день и время из текста", async () => {
    await bot.text("запишите завтра в 15", 100, { intent: "book", date: FRI, time: "15:00" });
    await bot.press("b:s:1");
    expect(bot.last().text).toContain("пятница, 25 декабря\n🕒 15:00–16:00");
    bot.confirmButton();
  });

  it("после вопроса о цене помнит, о какой услуге речь", async () => {
    await bot.text("сколько стоит маникюр", 100, { intent: "services", service_id: 2 });
    await bot.text("запишите завтра в 14", 100, { intent: "book", date: FRI, time: "14:00" });
    expect(bot.last().text).toContain("Маникюр");
    bot.confirmButton();
  });

  it("занятое время: предлагает свободное в тот же день", async () => {
    await bot.book(2, 2, at(FRI, 15), 200);
    await bot.text("маникюр завтра в 15", 100, { intent: "book", service_id: 2, date: FRI, time: "15:00" });
    expect(bot.last().text).toContain("15:00 недоступно");
    expect(bot.buttons().map((b) => b.text)).toContain("16:30");
  });

  it("отмена и перенос текстом находят нужную запись", async () => {
    await bot.book(1, 1, at(FRI, 15));
    await bot.book(2, 2, at("2026-12-26", 15));
    await bot.text("отмените", 100, { intent: "cancel" });
    expect(bot.last().text).toContain("Какую запись отменить");
    await bot.text("ту, что в субботу", 100, { intent: "cancel", current_booking_date: "2026-12-26" });
    expect(bot.last().text).toContain("Маникюр");
    await bot.press(bot.confirmButton());
    expect(await count(active)).toBe(1);
    await bot.text("перенесите стрижку на 17", 100, { intent: "reschedule", service_id: 1, date: FRI, time: "17:00" });
    await bot.press(bot.confirmButton());
    expect(await count(`${active} AND start_at = ?`, at(FRI, 17))).toBe(1);
  });

  it("выдуманные моделью идентификаторы и даты отбрасываются", async () => {
    await bot.text("x", 100, { intent: "book", service_id: 4, staff_id: 77, date: "2026-02-31", time: "27:99" });
    expect(bot.last().text).toContain("Выберите услугу"); // услуга 4 принадлежит другому предприятию
    await bot.text("x", 100, { intent: "book", service_id: 1, date: "2020-01-01", time: "15:00" });
    expect(bot.last().text).toContain("подходящего времени нет");
    expect(await count(active)).toBe(0);
  });

  it("новая просьба гасит старое подтверждение", async () => {
    await bot.text("стрижка", 100, { intent: "book", service_id: 1, date: FRI, time: "15:00" });
    await bot.text("а лучше маникюр", 100, { intent: "book", service_id: 2, date: "2026-12-27", time: null });
    await bot.text("да", 100, { intent: "unclear" });
    expect(await count(active)).toBe(0);
  });

  it("цены берутся из базы, а язык из сообщения", async () => {
    await env.DB.prepare("UPDATE services SET price = 8500 WHERE id = 1").run();
    await bot.text("Shash qiyu qansha turady", 100, { intent: "services", service_id: 1, language: "kk" });
    expect(bot.last().text).toBe("Шаш қию\n8\u00a0500\u00a0₸ · 60 мин");
    await bot.text("soch olish", 101, { intent: "services", service_id: 1, language: "uz" });
    expect(bot.last(101).text).toContain("Soch olish");
  });

  it("отвечает на языке каждого сообщения и помнит его", async () => {
    await bot.press("l:ru");
    await bot.text("Сәлеметсіз бе", 100, { intent: "greeting", language: "kk" });
    expect(bot.last().text).toContain("Қалай көмектесейін");
    await bot.text("hello", 100, { intent: "greeting", language: "en" });
    expect(bot.last().text).toContain("How can I help");
    await bot.text("16:30", 100, { intent: "greeting", language: null });
    expect(bot.last().text).toContain("How can I help"); // язык не определить: остаётся прежний
    await bot.press("m:my");
    expect(bot.last().text).toContain("no upcoming bookings");
    await bot.text("здравствуйте", 100, { intent: "greeting", language: "ru" });
    expect(bot.last().text).toContain("Чем помочь");
  });

  it("определяет язык и без модели", async () => {
    const cases: [string, string | null][] = [
      ["хочу записаться на завтра", "ru"], ["ертең шаш қиюға жазылайын", "kk"], ["erten shash kiuga zhazylaiyn", "kk"],
      ["ertaga soat 3 ga yozib qo'ying", "uz"], ["Эртага соч олдиришга ёзиб қўйинг", "uz"], ["I want to book a haircut", "en"],
      ["I don't know, can you help me", "en"], ["15:00", null], ["маникюр", null], ["ok", null],
    ];
    for (const [text, locale] of cases) expect(detectLanguage(text), text).toBe(locale);
    bot.model = null;
    await bot.press("l:ru");
    await bot.text("I want to book an appointment");
    expect(bot.last().text).toBe("Choose a service:");
  });

  it("слова подтверждения работают на всех языках", async () => {
    for (const [i, word] of ["Да!", "иә", "To'g'ri", "Yes"].entries()) {
      const user = 300 + i;
      await bot.press(`b:t:1:1:${at(FRI, 14 + i)}`, user);
      await bot.text(word, user);
      expect(await count(active), word).toBe(i + 1);
    }
  });
});

describe("оператор", () => {
  const GROUP = -500;
  beforeEach(() => env.DB.prepare("UPDATE businesses SET operator_chat_id = ? WHERE id = 'demo-salon'").bind(GROUP).run());
  const reply = (text: string, to: number, updateId: number) =>
    bot.raw({
      update_id: 900_000 + updateId,
      message: { message_id: 9, chat: { id: GROUP, type: "group" }, from: { id: 7, is_bot: false, first_name: "Оператор" }, text, reply_to_message: { message_id: to } },
    });

  it("жалоба уходит оператору, ответ возвращается клиенту, /close возвращает бота", async () => {
    await bot.text("мне испортили волосы", 100, { intent: "operator" });
    expect(bot.last(GROUP).text).toContain("мне испортили волосы");
    const { message_id } = (await env.DB.prepare("SELECT message_id FROM operator_messages").first<{ message_id: number }>())!;
    await reply("Приносим извинения", message_id, 1);
    expect(bot.last().text).toBe("👤 Оператор: Приносим извинения");
    await bot.text("жду звонка");
    expect(bot.last(GROUP).text).toContain("жду звонка");
    expect(bot.requests).toHaveLength(1); // во время разговора с оператором модель не вызывается
    await reply("/close", message_id, 2);
    await bot.text("привет", 100, { intent: "greeting" });
    expect(bot.requests).toHaveLength(2);
  });

  it("второе непонятное сообщение подряд уходит оператору", async () => {
    await bot.text("ыва", 100, { intent: "unclear" });
    expect(bot.messages(GROUP)).toHaveLength(0);
    await bot.text("ыва ыва");
    expect(bot.messages(GROUP)).toHaveLength(1);
  });

  it("без чата оператора клиент получает телефон", async () => {
    await env.DB.prepare("UPDATE businesses SET operator_chat_id = NULL").run();
    await bot.press("m:op");
    expect(bot.last().text).toContain("+7 700 000 00 00");
  });
});

describe("недоступность модели", () => {
  it("при сбое запись проходит кнопками", async () => {
    await bot.text("хочу записаться", 100, new ModelError("outage", "http_503"));
    expect(bot.last().text).toContain("Выберите услугу");
    await bot.press("b:s:1");
    await bot.press("b:w:1:0");
    await bot.press("b:d:1:0:20261225");
    await bot.press(bot.buttons().find((b) => b.text === "15:00")!.callback_data);
    await bot.press(bot.confirmButton());
    expect(await count(active)).toBe(1);
  });

  it("непонятный текст без модели ведёт в меню, а не к оператору", async () => {
    bot.model = null;
    await bot.text("ыва");
    await bot.text("ыва");
    expect(bot.last().text).toContain("Выберите действие кнопками");
  });

  it("после трёх сбоев подряд модель на минуту отключается", async () => {
    await bot.text("привет", 400, { intent: "greeting" }); // успешный ответ обнуляет счётчик сбоев
    for (let i = 1; i < 5; i++) await bot.text("запись", 400 + i, new ModelError("outage", "http_503"));
    expect(bot.requests).toHaveLength(4);
    expect(await env.KV.get("llm:down:platform")).toBe("1");
  });

  it("соблюдает лимиты на клиента и предприятие и считает токены", async () => {
    for (let i = 0; i < 7; i++) await bot.text("привет", 100, { intent: "greeting" });
    expect(bot.requests).toHaveLength(5);
    for (let i = 0; i < 5; i++) await bot.text("привет", 101);
    expect(bot.requests).toHaveLength(8);
    expect(await env.DB.prepare("SELECT input_tokens, output_tokens FROM llm_usage WHERE client_id = 0").first()).toEqual({
      input_tokens: 800, output_tokens: 80,
    });
  });

  it("ключевые слова на трёх языках", () => {
    const cases: [string, string][] = [
      ["хочу записаться", "book"], ["отменить запись", "cancel"], ["перенести запись", "reschedule"], ["сколько стоит?", "services"],
      ["жазылғым келеді", "book"], ["жазылуды болдырмау", "cancel"], ["басқа уақытқа ауыстыру", "reschedule"], ["бағасы қанша", "services"],
      ["yozilmoqchiman", "book"], ["yozuvni bekor qiling", "cancel"], ["ko‘chirish kerak", "reschedule"], ["narxi qancha", "services"],
    ];
    for (const [text, intent] of cases) expect(understandByRules(text).intent, text).toBe(intent);
  });
});

describe("персональные данные", () => {
  it("скрывает телефоны, почту, ники, ссылки, ИИН и карты, но не даты", () => {
    expect(redact("мой номер +7 (701) 123-45-67, почта a.b@mail.kz")).toBe("мой номер [phone], почта [email]");
    expect(redact("87011234567 @my_nick t.me/abc https://x.kz/1")).toBe("[phone] [username] [link] [link]");
    expect(redact("ИИН 900101300123, карта 4400 1234 5678 9010")).toBe("ИИН [number], карта [number]");
    expect(redact("24.12.2026 15:00")).toBe("24.12.2026 15:00");
    expect(redact("2026-12-24 в 15:30, с 10 до 12")).toBe("2026-12-24 в 15:30, с 10 до 12");
    expect(redact("24.12.2026 87011234567")).toBe("24.12.2026 [phone]");
  });

  it("модели не уходят имя, id и телефон клиента", async () => {
    await bot.text("запишите, мой номер 87011234567", 987654321, { intent: "book" });
    const payload = JSON.stringify(bot.requests);
    expect(payload).toContain("[phone]");
    for (const secret of ["Секретное", "987654321", "87011234567"]) expect(payload).not.toContain(secret);
  });

  it("журнал ошибок обезличен", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await bot.text("тайна 87011234567", 987654321, new ModelError("bad_output", "invalid_json"));
    const rows = JSON.stringify((await env.DB.prepare("SELECT * FROM error_log").all()).results) + JSON.stringify(log.mock.calls);
    log.mockRestore();
    expect(rows).toContain("llm_bad_output");
    for (const secret of ["тайна", "Секретное", "987654321", "87011234567"]) expect(rows).not.toContain(secret);
  });
});

describe("адаптер OpenAI-совместимых сервисов", () => {
  const request: NluRequest = {
    text: "привет", currentLanguage: "ru", today: "2026-12-24", weekday: 4, localTime: "09:00", business: { name: "x", description: null }, services: [], staff: [], draft: null,
  };
  const json = (body: unknown) => Response.json(body);
  const reply = (content: string, finish_reason = "stop") =>
    json({ choices: [{ finish_reason, message: { content } }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
  const model = (doFetch: () => Promise<Response>, timeoutMs = 1000) => {
    const spy = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(doFetch);
    const m = new OpenAiCompatibleModel({
      baseUrl: "https://llm.test/v1/", apiKey: "k", model: "any/model", timeoutMs,
      extraBody: { provider: { data_collection: "deny" } }, fetch: spy as unknown as typeof fetch,
    });
    return { m, spy };
  };
  const good = JSON.stringify(said({ intent: "greeting" }));

  it("отправляет схему и настройки сервиса, разбирает ответ", async () => {
    const { m, spy } = model(async () => reply(`\`\`\`json\n${good}\n\`\`\``));
    expect(await m.understand(request)).toMatchObject({ output: { intent: "greeting" }, inputTokens: 5, outputTokens: 2 });
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe("https://llm.test/v1/chat/completions");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: "any/model", provider: { data_collection: "deny" } });
    expect(body.response_format.json_schema).toMatchObject({ strict: true, schema: { additionalProperties: false } });
  });

  it("повторяет запрос при временном сбое и не повторяет при ошибке ключа", async () => {
    const answers = [new Response("", { status: 503 }), reply(good)];
    const flaky = model(async () => answers.shift()!);
    expect((await flaky.m.understand(request)).output.intent).toBe("greeting");
    const denied = model(async () => new Response("", { status: 401 }));
    await expect(denied.m.understand(request)).rejects.toMatchObject({ kind: "outage", message: "http_401" });
    expect(denied.spy).toHaveBeenCalledTimes(1);
  });

  it("отклоняет обрезанный, неверный и чужой по формату ответ", async () => {
    for (const r of [() => reply(good, "length"), () => reply("не json"), () => reply('{"intent":"hack"}'), () => Response.json({ error: { message: "x" } })]) {
      await expect(model(async () => r()).m.understand(request)).rejects.toMatchObject({ kind: "bad_output" });
    }
  });

  it("не ждёт дольше заданного срока", async () => {
    const slow = new OpenAiCompatibleModel({
      baseUrl: "https://llm.test", apiKey: "k", model: "m", timeoutMs: 50,
      fetch: ((_: string, init: RequestInit) =>
        new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)))) as unknown as typeof fetch,
    });
    await expect(slow.understand(request)).rejects.toMatchObject({ kind: "outage" });
  });
});

it("тексты ботов переведены полностью", () => {
  for (const locale of ["kk", "uz", "en"] as const) {
    for (const [key, value] of Object.entries(messages[locale])) {
      if (typeof value !== "string" || ["minutes", "chooseLanguage", "operator", "operatorReply"].includes(key)) continue;
      expect(value, `${locale}.${key}`).not.toBe(messages.ru[key as "menu"]);
    }
  }
  expect(NOW).toBeGreaterThan(0);
});
