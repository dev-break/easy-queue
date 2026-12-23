import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OPERATOR_CHAT, type Stand, startStand } from "../../scripts/stand.ts";
import { addDays, shortDateParts } from "./dates.ts";

const said = (o: object) =>
  JSON.stringify({
    intent: "unclear", language: "ru", service_id: null, staff_id: null, date: null, time: null,
    time_from: null, time_to: null, current_booking_date: null, reply: null, ...o,
  });

// Ближайшие рабочие дни (воскресенье выходной), не раньше завтрашнего.
const days: string[] = [];
for (let i = 1; days.length < 3; i++) {
  const d = addDays(i);
  if (new Date(`${d}T00:00:00Z`).getUTCDay() !== 0) days.push(d);
}
const [day1, day2, day3] = days as [string, string, string];

let stand: Stand;
beforeAll(async () => {
  stand = await startStand({
    modelRules: [
      { match: "маникюр на 15", answer: said({ intent: "book", service_id: 2, date: day1, time: "15:00" }) },
      { match: "шаш қиюға", answer: said({ intent: "book", language: "kk", service_id: 1, date: day1, time: "11:00" }) },
      { match: "soch olishga", answer: said({ intent: "book", language: "uz", service_id: 1, date: day1, time: "12:00" }) },
      { match: "перенесите", answer: said({ intent: "reschedule", date: day2, time: "16:00" }) },
      { match: "отмените", answer: said({ intent: "cancel" }) },
      { match: "верните деньги", answer: said({ intent: "operator" }) },
      { match: "привет", answer: said({ intent: "greeting" }) },
    ],
  });
});
afterAll(() => stand?.stop());

interface Msg {
  message_id: number;
  from: string;
  text: string;
  deleted: boolean;
  keyboard?: { text: string; callback_data: string }[][];
}

async function sim<T>(path: string, body?: object): Promise<T> {
  const r = await fetch(`${stand.telegram}/sim/${path}`, body && { method: "POST", body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json() as Promise<T>;
}

/** Воркер отвечает 200 только после обработки, поэтому пустая очередь означает, что бот закончил. */
async function settled(): Promise<void> {
  for (;;) {
    const r = await fetch(`${stand.telegram}/bot7000000001:STAND/getWebhookInfo`);
    const { result } = (await r.json()) as { result: { pending_update_count: number; last_error_message?: string } };
    if (result.last_error_message) throw new Error(`вебхук: ${result.last_error_message}\n${stand.workerLog()}`);
    if (result.pending_update_count === 0) return;
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** Эмулятор хранит разметку как текст, человек её не видит. */
const plain = (text: string) => text.replace(/<[^>]+>/g, "").replaceAll("&amp;", "&");

const transcript = async (chat: number) =>
  (await sim<{ messages: Msg[] }>(`chat/${chat}`)).messages.filter((m) => !m.deleted).map((m) => ({ ...m, text: plain(m.text) }));

/** Человек в личном чате с ботом. */
class Person {
  readonly id: number;
  constructor(id: number) {
    this.id = id;
  }
  async say(text: string): Promise<Msg> {
    await sim("message", { user_id: this.id, username: `user${this.id}`, first_name: "Тест", text });
    await settled();
    return this.last();
  }
  async tap(label: string): Promise<Msg> {
    await sim("callback", { user_id: this.id, username: `user${this.id}`, first_name: "Тест", label });
    await settled();
    return this.last();
  }
  async last(): Promise<Msg> {
    const m = (await transcript(this.id)).filter((x) => x.from === "bot").at(-1);
    if (!m) throw new Error(`бот не ответил\n${stand.workerLog()}`);
    return m;
  }
}

describe("клиент в Telegram", () => {
  it("первый запуск и запись одними кнопками", async () => {
    const p = new Person(5001);
    expect((await p.say("/start")).text).toContain("Выберите язык");
    expect((await p.tap("Русский")).text).toContain("Салон «Демо»");
    await p.tap("☰ Меню");
    expect((await p.tap("📅 Записаться")).text).toBe("Выберите услугу:");
    await p.tap("Стрижка · 7\u00a0000\u00a0₸");
    await p.tap("👤 Айгуль");
    await p.tap(shortDateParts(day1, "ru"));
    const proposal = await p.tap("10:00");
    expect(proposal.text).toContain("Проверьте запись");
    expect((await p.tap("✅ Подтвердить")).text).toContain("Вы записаны");
    expect((await p.tap("🗒 Мои записи")).text).toMatch(/Стрижка[^]*10:00[^]*Айгуль/);
  });

  it("запись, перенос и отмена обычным текстом", async () => {
    const p = new Person(5002);
    expect((await p.say("Можно маникюр на 15?")).text).toContain("15:00");
    expect((await p.say("да")).text).toContain("Вы записаны");
    expect((await p.say("перенесите, пожалуйста")).text).toContain("Перенести запись");
    expect((await p.tap("✅ Подтвердить")).text).toContain("перенесена");
    expect((await p.say("отмените")).text).toContain("Отменить эту запись?");
    expect((await p.tap("Да, отменить")).text).toContain("отменена");
    // В переписке остались только итоги: записан, перенесена, отменена.
    expect((await transcript(5002)).filter((m) => m.from === "bot").map((m) => m.text.split("\n")[0])).toEqual([
      "🎉 Вы записаны!", "✅ Запись перенесена", "🗑 Запись отменена",
    ]);
  });

  it("казахский и узбекский", async () => {
    const kk = new Person(5003);
    expect((await kk.say("Ертең шаш қиюға жазылайын")).text).toContain("Жазылуды тексеріңіз");
    expect((await kk.say("иә")).text).toContain("Сіз жазылдыңыз");
    const uz = new Person(5004);
    expect((await uz.say("Ertaga soch olishga yozing")).text).toContain("Yozuvni tekshiring");
    expect((await uz.tap("✅ Tasdiqlash")).text).toContain("Siz yozildingiz");
  });

  it("одновременные подтверждения одного времени по HTTP: успешно только одно", async () => {
    const people = Array.from({ length: 8 }, (_, i) => new Person(6000 + i));
    const tokens: string[] = [];
    for (const p of people) {
      await p.say("/start");
      await p.tap("Русский");
      await p.tap("☰ Меню");
      await p.tap("📅 Записаться");
      await p.tap("Маникюр · 9\u00a0000\u00a0₸");
      await p.tap(shortDateParts(day3, "ru"));
      tokens.push((await p.tap("17:00")).keyboard![0]![0]!.callback_data);
    }
    // Секрет вебхука создала админка; настоящий Telegram знает его из setWebhook.
    const { calls } = await sim<{ calls: { params: { secret_token: string } }[] }>("outbox?method=setWebhook");
    const secret = calls.at(-1)!.params.secret_token;
    // tgfake доставляет обновления по одному, поэтому гонку создаём прямыми параллельными запросами.
    await Promise.all(
      people.map(async (p, i) => {
        const { message_id } = await p.last();
        const r = await fetch(`${stand.worker}/telegram/demo-salon`, {
          method: "POST",
          headers: { "x-telegram-bot-api-secret-token": secret },
          body: JSON.stringify({
            update_id: 1_000_000 + i,
            callback_query: {
              id: `race-${i}`, chat_instance: "1", data: tokens[i], from: { id: p.id, is_bot: false, first_name: "Тест" },
              message: { message_id, date: 1, chat: { id: p.id, type: "private", first_name: "Тест" } },
            },
          }),
        });
        expect(r.status).toBe(200);
      }),
    );
    const texts = await Promise.all(people.map(async (p) => (await transcript(p.id)).map((m) => m.text).join("\n")));
    expect(texts.filter((t) => t.includes("Вы записаны"))).toHaveLength(1);
    expect(texts.filter((t) => t.includes("только что заняли"))).toHaveLength(7);
  });

  it("жалоба доходит до оператора, а его ответ до клиента", async () => {
    const p = new Person(5005);
    expect((await p.say("верните деньги")).text).toContain("Передал ваш вопрос оператору");
    const forwarded = (await transcript(OPERATOR_CHAT)).at(-1)!;
    expect(forwarded.text).toContain("верните деньги");
    const answer = (text: string) =>
      sim("message", {
        chat_id: OPERATOR_CHAT, chat_type: "group", user_id: 7001, username: "operator", text,
        reply_to_message_id: forwarded.message_id,
      }).then(settled);
    await answer("Разберёмся сегодня");
    expect((await p.last()).text).toBe("👤 Оператор: Разберёмся сегодня");
    await answer("/close");
    expect((await p.last()).text).toContain("завершил диалог");
    expect((await p.say("привет")).text).toContain("Чем помочь?");
  });

  it("чужой секрет вебхука отклоняется", async () => {
    const r = await fetch(`${stand.worker}/telegram/demo-salon`, {
      method: "POST", headers: { "x-telegram-bot-api-secret-token": "wrong" }, body: "{}",
    });
    expect(r.status).toBe(403);
  });

  // Последний тест: останавливает процесс модели.
  it("после отключения модели запись доступна кнопками", async () => {
    stand.model!.kill("SIGTERM");
    const p = new Person(5006);
    await p.say("/start");
    await p.tap("Русский");
    expect((await p.say("что-то непонятное")).text).toContain("Выберите действие кнопками");
    expect((await p.say("хочу записаться")).text).toBe("Выберите услугу:");
    await p.tap("Окрашивание · 20\u00a0000\u00a0₸");
    await p.tap(shortDateParts(day2, "ru"));
    await p.tap("14:00");
    expect((await p.tap("✅ Подтвердить")).text).toContain("Вы записаны");
  });
});
