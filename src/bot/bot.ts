import { type Api, Bot, type BotConfig, type Context } from "grammy";
import type {
  Answer,
  Booking,
  Business,
  Client,
  Conversation,
  Draft,
  PendingAction,
  Service,
  TenantRepo,
} from "../db/tenant-repo.ts";
import type { Question } from "../domain/config.ts";
import type { BookingOutcome, Scheduling } from "../domain/scheduling.ts";
import type { Slot } from "../domain/slots.ts";
import { addDays, formatMinutes, isValidDate, toLocal, weekday } from "../domain/time.ts";
import type { Env } from "../env.ts";
import { logError } from "../log.ts";
import type { Greetings, GreetingTexts } from "../nlu/greeting.ts";
import { LOCALES, type LanguageModel, type Locale, type NluRequest, type Understanding } from "../nlu/types.ts";
import { detectLanguage } from "../nlu/rules.ts";
import { assistantReady, understand } from "../nlu/understander.ts";
import { businessCacheKey } from "../telegram/connection.ts";
import { type Html, html, lines, type Text } from "../telegram/html.ts";
import type { Button, Keyboard, Messenger } from "../telegram/messenger.ts";
import { withThinking } from "../telegram/thinking.ts";
import { bookingCard, bookingLine, dateTime, longDate, price, serviceName, shortDate, textsFor, yesOrNo } from "./i18n.ts";
import { messages } from "./texts.ts";

const CONFIRM_TTL = 10 * 60;
const OPERATOR_TTL = 2 * 60 * 60;
/** Telegram принимает не больше 100 кнопок в сообщении. */
const MAX_TIME_BUTTONS = 92;

export interface BotDeps {
  env: Env;
  business: Business;
  repo: TenantRepo;
  scheduling: Scheduling;
  telegram: Messenger;
  /** undefined: взять модель из настроек */
  model?: LanguageModel | null;
  greetings: Greetings;
  /** работа, которую можно закончить после ответа Telegram */
  defer: (work: Promise<unknown>) => void;
  now: number;
}

type Style = "primary" | "success" | "danger";
const btn = (text: string, callback_data: string, style?: Style): Button => ({ text, callback_data, ...(style && { style }) });

function rows(buttons: Button[], perRow: number): Keyboard {
  const result: Keyboard = [];
  for (let i = 0; i < buttons.length; i += perRow) result.push(buttons.slice(i, i + perRow));
  return result;
}

const compactDate = (date: string) => date.replaceAll("-", "");
const expandDate = (value: string) => `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;

type Flavored = Context & { session: Session };

/** Собирает бота grammY для одного предприятия. */
export function createBot(token: string, config: BotConfig<Flavored>, makeDeps: (api: Api) => BotDeps): Bot<Flavored> {
  const bot = new Bot<Flavored>(token, config);
  const deps = makeDeps(bot.api);
  const { business, repo, telegram, now } = deps;

  bot
    .filter((ctx) => ctx.chat?.id === business.operator_chat_id)
    .on("message:text")
    .filter((ctx) => ctx.message.reply_to_message !== undefined)
    .use(async (ctx, next) => {
      if (!(await handleOperatorReply(deps, ctx.chat.id, ctx.message.text, ctx.message.reply_to_message!.message_id))) {
        await next();
      }
    });

  // Подключение группы операторов: /operators <код из админки>
  bot.chatType(["group", "supergroup"]).command("operators", async (ctx) => {
    if (await repo.claimOperatorCode(ctx.match.trim(), ctx.chat.id, now)) {
      await deps.env.KV.delete(businessCacheKey(business.id));
      await telegram.send(ctx.chat.id, "Группа подключена. Сюда будут приходить вопросы клиентов: отвечайте на них ответом на сообщение.");
    } else {
      await telegram.send(ctx.chat.id, "Код не подошёл или устарел. Получите новый в админке, раздел «Подключения».");
    }
  });

  // В группах бот отвечает только на ответы оператора, поэтому остальное только для личных чатов.
  const dm = bot.chatType("private");
  dm.use(async (ctx, next) => {
    if (!ctx.from) return;
    const client = await repo.upsertClient(ctx.from.id, ctx.from.first_name.slice(0, 64), now);
    const conversation = await repo.conversation(client.id, now);
    ctx.session = new Session(deps, client, conversation, ctx.from.language_code, ctx.chat.id);
    try {
      await next();
      await ctx.session.tidy();
      await repo.saveConversation(client.id, conversation, now);
    } catch (error) {
      await logError(deps.env.DB, now, business.id, "update_failed", error);
      await telegram.trySend(ctx.chat.id, messages[ctx.session.locale].error);
    }
  });
  dm.command("start", (ctx) => ctx.session.start());
  dm.command("menu", (ctx) => ctx.session.showMenu());
  dm.command("lang", (ctx) => ctx.session.chooseLanguage());
  dm.on("callback_query:data", async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => undefined);
    await ctx.session.onButton(ctx.callbackQuery.data, ctx.callbackQuery.message?.message_id ?? null);
  });
  dm.on("message:text", (ctx) => ctx.session.onText(ctx.message.text, ctx.message.message_id));
  dm.on("message:contact", (ctx) => ctx.session.onContact(ctx.message.contact.phone_number, ctx.message.message_id));
  dm.on("message", (ctx) => ctx.session.onUnsupported());
  return bot;
}

/** Оператор отвечает на пересланное сообщение, бот передаёт ответ клиенту. /close завершает диалог. */
async function handleOperatorReply(deps: BotDeps, chatId: number, text: string, replyTo: number): Promise<boolean> {
  const { repo, telegram, now, business } = deps;
  const client = await repo.clientByOperatorMessage(replyTo);
  if (!client) return false;
  const t = messages[client.locale ?? business.default_locale];
  const conversation = await repo.conversation(client.id, now);
  const closing = /^\/close\b/.test(text);
  conversation.operatorUntil = closing ? 0 : now + OPERATOR_TTL;
  await repo.saveConversation(client.id, conversation, now);
  try {
    if (closing) await telegram.send(client.telegram_user_id, t.operatorClosed);
    else await telegram.send(client.telegram_user_id, html`👤 <b>${t.operatorReply}</b> ${text}`, [[btn(t.backToBot, "m:bot")]]);
  } catch (error) {
    await logError(deps.env.DB, now, business.id, "operator_reply_failed", error);
    await telegram.trySend(chatId, "Сообщение клиенту не доставлено.");
  }
  return true;
}

const mapUrl = (name: string, address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${address}, ${name}`)}`;

/** Обработка одного обновления одного клиента. */
class Session {
  readonly #d: BotDeps;
  readonly #client: Client;
  readonly #conv: Conversation;
  readonly #chatId: number;
  /** сообщение с кнопками, которое надо заменить, а не дублировать */
  #editId: number | null = null;
  /** сообщения этого ответа: временные и те, что останутся в переписке */
  #shown: number[] = [];
  #kept: number[] = [];
  /** сообщения, нужные только чтобы убрать кнопки под полем ввода */
  readonly #helpers = new Set<number>();
  /** живая фраза от модели, встанет над первым же ответом */
  #phrase: string | null = null;
  /** язык приложения Telegram, если бот на нём говорит */
  readonly #appLocale: Locale | null;
  locale: Locale;

  constructor(deps: BotDeps, client: Client, conversation: Conversation, languageCode: string | undefined, chatId: number) {
    this.#d = deps;
    this.#client = client;
    this.#conv = conversation;
    this.#chatId = chatId;
    this.#appLocale = LOCALES.find((l) => l === languageCode?.toLowerCase().split("-")[0]) ?? null;
    this.locale = client.locale ?? this.#appLocale ?? deps.business.default_locale;
  }

  get #t() {
    return textsFor(this.#d.business, this.locale);
  }

  /**
   * Показывает экран: заменяет нажатое сообщение или отправляет новое.
   * keep: сообщение останется в переписке навсегда, например «Вы записаны».
   */
  async #reply(text: Text, keyboard?: Keyboard, keep = false): Promise<void> {
    const { telegram } = this.#d;
    const body = this.#phrase ? lines(html`<i>${this.#phrase}</i>`, "", text) : text;
    this.#phrase = null;
    if (this.#conv.keyboardShown) {
      this.#conv.keyboardShown = false;
      const helper = await telegram.hideKeyboard(this.#chatId);
      this.#helpers.add(helper);
      this.#shown.push(helper);
    }
    const target = this.#editId;
    this.#editId = null;
    const id = target === null ? await telegram.send(this.#chatId, body, keyboard) : await telegram.edit(this.#chatId, target, body, keyboard);
    (keep ? this.#kept : this.#shown).push(id);
  }

  /** Убирает прежние экраны, когда новый уже на месте: переписка остаётся чистой и не мигает. */
  async tidy(): Promise<void> {
    if (this.#shown.length + this.#kept.length === 0) return;
    const alive = new Set([...this.#shown, ...this.#kept]);
    const helper = this.#shown.filter((id) => this.#helpers.has(id));
    await this.#d.telegram.remove(this.#chatId, [...this.#conv.screens.filter((id) => !alive.has(id)), ...helper]);
    this.#conv.screens = this.#shown.filter((id) => !this.#helpers.has(id));
  }

  // --- Входящие события ---

  async start(): Promise<void> {
    this.#conv.operatorUntil = 0;
    this.#conv.draft = null;
    if (this.#client.locale) return this.#greet();
    if (!this.#appLocale) return this.chooseLanguage();
    // Язык приложения не всегда родной, поэтому в первом приветствии рядом есть кнопка смены языка.
    await this.#switchLocale(this.#appLocale);
    return this.#greet(true);
  }

  /** Приветствие организации. Кнопок почти нет намеренно: клиенту проще написать, чем искать нужную. */
  async #greet(guessed = false): Promise<void> {
    const { business, greetings, defer, telegram } = this.#d;
    const own = business.config.texts.hello?.[this.locale];
    const ready = await assistantReady({ ...this.#d, businessId: business.id });
    let written: GreetingTexts | null = null;
    if (!own && ready) {
      const current = await greetings.current();
      written = current.texts;
      if (!written) {
        await telegram.typing(this.#chatId);
        written = await withThinking(telegram, this.#chatId, this.#t.thinking, greetings.write());
      } else if (current.stale) defer(greetings.write());
    }
    const body = own ? this.#t.hello(business.name) : (written?.[this.locale] ?? (await this.#standardGreeting()));
    await this.#reply(
      own ? body : lines(html`👋 <b>${this.#t.greet(this.#client.name)}</b>`, "", body),
      ready ? [[...this.#menuRow(), ...(guessed ? [btn(this.#t.language, "m:lang")] : [])]] : this.#menuKeyboard(),
    );
  }

  /** Без модели обзор услуг составляет сервер. */
  async #standardGreeting(): Promise<Text> {
    const services = await this.#d.repo.services();
    const names = services.slice(0, 6).map((s) => serviceName(s, this.locale));
    const more = services.length > names.length ? "…" : "";
    return lines(this.#t.hello(this.#d.business.name), ...(names.length > 0 ? ["", `📋 ${names.join(", ")}${more}`] : []));
  }

  async chooseLanguage(): Promise<void> {
    await this.#reply(lines("🌐", this.#t.chooseLanguage), this.#languageKeyboard());
  }

  async showMenu(): Promise<void> {
    await this.#reply(this.#t.menu, this.#menuKeyboard());
  }

  async onUnsupported(): Promise<void> {
    await this.#reply(this.#t.textOnly, this.#menuKeyboard());
  }

  async onContact(phone: string, messageId: number): Promise<void> {
    const number = phone.startsWith("+") ? phone : `+${phone}`;
    // Телефон не должен попасть в модель, поэтому вне вопроса и разговора с оператором он не нужен.
    if (this.#conv.operatorUntil > this.#d.now || this.#conv.draft?.asking) return this.onText(number, messageId);
    return this.onUnsupported();
  }

  async onText(raw: string, messageId: number): Promise<void> {
    const text = raw.trim();
    if (this.#conv.operatorUntil > this.#d.now) {
      await this.#switchLocale(detectLanguage(text));
      if (!(await this.#forwardToOperator(text))) return this.#operatorUnavailable();
      // «Глаза» на сообщении клиента вместо отдельного ответа «передал».
      if (await this.#d.telegram.react(this.#chatId, messageId, "👀")) return;
      return this.#reply(this.#t.operatorForwarded, [[btn(this.#t.backToBot, "m:bot")]]);
    }

    // Ответ на вопрос организации. В модель он не уходит: здесь бывают телефоны и имена.
    if (this.#conv.draft?.asking) {
      // Кнопки под полем ввода присылают свой текст обычным сообщением.
      const pressed = (key: "toMenu" | "skip") => LOCALES.some((l) => messages[l][key] === text);
      if (pressed("toMenu")) return this.#onMenu("menu");
      return this.#onAnswer(this.#conv.draft, pressed("skip") ? null : text);
    }

    const reply = yesOrNo(text, this.locale);
    if (reply) {
      const pendingId = await this.#d.repo.livePendingId(this.#client.id, this.#d.now);
      if (pendingId) {
        await this.#switchLocale(reply.locale);
        return reply.answer === "yes" ? this.#confirm(pendingId) : this.#decline();
      }
    }

    await this.#onFreeText(text);
  }

  /** Отвечаем на языке последнего сообщения. null: язык по сообщению не понять, оставляем прежний. */
  async #switchLocale(locale: Locale | null): Promise<void> {
    if (!locale || locale === this.#client.locale) return;
    this.locale = locale;
    this.#client.locale = locale;
    await this.#d.repo.setLocale(this.#client.id, locale);
  }

  async #onFreeText(text: string): Promise<void> {
    const { telegram } = this.#d;
    await telegram.typing(this.#chatId);
    const work = understand({ ...this.#d, businessId: this.#d.business.id }, this.#client.id, await this.#nluRequest(text));
    // Язык ответа ещё не известен, поэтому статус показываем на языке, который видно по самому тексту.
    const { thinking } = messages[detectLanguage(text) ?? this.locale];
    const { result, degraded } = await withThinking(telegram, this.#chatId, thinking, work);

    await this.#switchLocale(result.language);
    this.#phrase = result.phrase;
    if (result.intent !== "unclear") this.#conv.unclearCount = 0;

    switch (result.intent) {
      case "book":
      case "reschedule":
      case "cancel":
        // Новая просьба заменяет старое предложение, иначе «да» могло бы подтвердить не то.
        await this.#d.repo.dropPending(this.#client.id, this.#d.now);
        this.#conv.draft = this.#mergeDraft(result.intent, result);
        return this.#advance();
      case "my_bookings":
        return this.#showBookings();
      case "services":
        // «Сколько стоит стрижка?», затем «запишите на пятницу»: клиент имеет в виду ту же услугу.
        if (result.serviceId) this.#conv.draft = { intent: "book", serviceId: result.serviceId };
        return this.#showServices(result.serviceId);
      case "business_info":
        return this.#showInfo();
      case "greeting":
        return degraded ? this.showMenu() : this.#reply(this.#t.ask, [this.#menuRow()]);
      case "operator":
        return this.#callOperator(text);
      case "unclear":
        if (degraded) return this.#reply(this.#t.fallback, this.#menuKeyboard());
        this.#conv.unclearCount++;
        if (this.#conv.unclearCount >= 2) {
          this.#conv.unclearCount = 0;
          return this.#callOperator(text);
        }
        return this.#reply(this.#t.unclear, this.#menuKeyboard());
    }
  }

  async onButton(data: string, messageId: number | null): Promise<void> {
    // Заменяем только временный экран. «Вы записаны» и ответы оператора остаются как были.
    this.#editId = messageId !== null && this.#conv.screens.includes(messageId) ? messageId : null;
    const [scope, action = "", a = "", b = "", c = ""] = data.split(":");
    // Любая другая кнопка означает, что клиент передумал отвечать на вопрос.
    if (scope !== "q" && this.#conv.draft) this.#conv.draft.asking = null;
    switch (scope) {
      case "q":
        return this.#onAnswer(this.#conv.draft, null);
      case "m":
        return this.#onMenu(action);
      case "l": {
        const locale = LOCALES.find((l) => l === action);
        if (!locale) return;
        await this.#switchLocale(locale);
        return this.#greet();
      }
      case "b":
        return this.#onBookButton(action, a, b, c);
      case "r":
      case "c":
        return this.#onBookingButton(scope, action, a, b);
      case "ok":
        return this.#confirm(action);
      case "no":
        return this.#decline();
    }
  }

  async #onMenu(action: string): Promise<void> {
    switch (action) {
      case "book":
        this.#conv.draft = { intent: "book" };
        return this.#advance();
      case "my":
        return this.#showBookings();
      case "svc":
        return this.#showServices(null);
      case "info":
        return this.#showInfo();
      case "op":
        return this.#callOperator(null);
      case "lang":
        return this.chooseLanguage();
      default:
        // «Меню» и «Вернуться к боту»
        this.#conv.operatorUntil = 0;
        this.#conv.draft = null;
        return this.showMenu();
    }
  }

  /** Данные кнопок приходят от клиента, поэтому каждое значение дальше проверяется по базе. */
  async #onBookButton(action: string, a: string, b: string, c: string): Promise<void> {
    const serviceId = Number(a);
    const staffId = Number(b) || null;
    const answers = this.#conv.draft?.answers;
    if (action === "s") {
      // Сохраняем день и время, если клиент уже назвал их текстом.
      const known = this.#conv.draft?.intent === "book" ? this.#conv.draft : null;
      this.#conv.draft = { ...known, intent: "book", serviceId };
    } else if (action === "w") {
      const known = this.#conv.draft?.intent === "book" ? this.#conv.draft : null;
      this.#conv.draft = { ...known, intent: "book", serviceId, staffId };
    } else if (action === "d") {
      this.#conv.draft = { intent: "book", serviceId, staffId, date: expandDate(c), answers };
    } else if (action === "t") {
      const { date, minutes } = toLocal(Number(c) || 0, this.#d.business.timezone);
      this.#conv.draft = { intent: "book", serviceId, staffId, date, time: minutes, answers };
    } else if (action === "x") {
      this.#conv.draft = { intent: "book", serviceId, staffId, answers };
    } else return;
    return this.#advance();
  }

  async #onBookingButton(scope: "r" | "c", action: string, a: string, b: string): Promise<void> {
    const bookingId = Number(a);
    const intent = scope === "r" ? "reschedule" : "cancel";
    const known = this.#conv.draft?.intent === intent ? this.#conv.draft : null;
    if (action === "s") this.#conv.draft = { ...known, intent, bookingId };
    else if (action === "x") this.#conv.draft = { intent, bookingId };
    else if (action === "d") this.#conv.draft = { intent, bookingId, date: expandDate(b) };
    else if (action === "t") {
      const { date, minutes } = toLocal(Number(b) || 0, this.#d.business.timezone);
      this.#conv.draft = { intent, bookingId, date, time: minutes };
    } else return;
    return this.#advance();
  }

  // --- Запрос к модели ---

  async #nluRequest(text: string): Promise<NluRequest> {
    const [services, staff] = await Promise.all([this.#d.repo.services(), this.#d.repo.staff()]);
    const local = toLocal(this.#d.now, this.#d.business.timezone);
    const draft = this.#conv.draft;
    return {
      text,
      currentLanguage: this.locale,
      today: local.date,
      weekday: weekday(local.date),
      localTime: formatMinutes(local.minutes),
      services: services.map((s) => ({
        id: s.id,
        names: [...new Set([s.name_ru, s.name_kk, s.name_uz, s.name_en].filter((n) => n !== null))],
        durationMin: s.duration_min,
      })),
      staff,
      business: { name: this.#d.business.name, description: this.#d.business.config.description || null },
      draft: draft && {
        intent: draft.intent,
        service_id: draft.serviceId ?? null,
        date: draft.date ?? null,
        time: draft.time == null ? null : formatMinutes(draft.time),
      },
    };
  }

  /** Дополняет прошлый черновик той же темы новыми сведениями; новое важнее старого. */
  #mergeDraft(intent: Draft["intent"], u: Understanding): Draft {
    const old = this.#conv.draft?.intent === intent ? this.#conv.draft : null;
    const saidTime = u.time !== null || u.timeFrom !== null || u.timeTo !== null;
    const serviceChanged = u.serviceId !== null && old?.serviceId != null && u.serviceId !== old.serviceId;
    return {
      intent,
      serviceId: u.serviceId ?? old?.serviceId,
      staffId: u.staffId ?? (serviceChanged ? undefined : old?.staffId),
      date: u.date ?? old?.date,
      time: saidTime ? u.time : old?.time,
      timeFrom: saidTime ? u.timeFrom : old?.timeFrom,
      timeTo: saidTime ? u.timeTo : old?.timeTo,
      bookingId: old?.bookingId,
      currentBookingDate: u.currentBookingDate ?? old?.currentBookingDate,
      answers: old?.answers,
    };
  }

  // --- Шаги сценария: спрашиваем первое, чего не хватает ---

  async #advance(): Promise<void> {
    const draft = this.#conv.draft;
    if (!draft) return this.showMenu();
    return draft.intent === "book" ? this.#advanceBook(draft) : this.#advanceExisting(draft);
  }

  async #advanceBook(draft: Draft): Promise<void> {
    const service = draft.serviceId ? await this.#d.repo.service(draft.serviceId) : null;
    if (!service) return this.#askService();

    const staff = await this.#d.repo.staffForService(service.id);
    if (draft.staffId && !staff.some((s) => s.id === draft.staffId)) draft.staffId = undefined;
    // Если день уже назван, лишний вопрос о специалисте не задаём.
    if (this.#d.business.config.staffChoice === "ask" && draft.staffId === undefined && staff.length > 1 && !draft.date) {
      return this.#reply(lines(html`<b>${serviceName(service, this.locale)}</b>`, this.#t.chooseStaff), [
        [btn(`✨ ${this.#t.anyStaff}`, `b:w:${service.id}:0`, "primary")],
        ...rows(staff.map((s) => btn(`👤 ${s.name}`, `b:w:${service.id}:${s.id}`)), 2),
        this.#menuRow(),
      ]);
    }

    const staffIds = draft.staffId ? [draft.staffId] : staff.map((s) => s.id);
    const key = `${service.id}:${draft.staffId ?? 0}`;
    const slot = await this.#pickSlot(draft, staffIds, service.duration_min, {
      date: (d) => `b:d:${key}:${compactDate(d)}`,
      time: (s) => `b:t:${key}:${s.start}`,
      otherDay: `b:x:${key}`,
    });
    if (!slot) return;

    if (await this.#askNextQuestion(draft)) return;
    // В базу вопрос идёт на русском, для сотрудника; клиент видит его на своём языке.
    const answers = this.#answers(draft, "ru");
    const action: PendingAction = {
      kind: "create",
      serviceId: service.id,
      staffId: slot.staffId,
      startAt: slot.start,
      endAt: slot.start + service.duration_min * 60,
      price: service.price,
      answers,
    };
    const card = bookingCard(
      {
        service: serviceName(service, this.locale),
        startAt: action.startAt,
        endAt: action.endAt,
        staff: staff.find((s) => s.id === slot.staffId)!.name,
        price: { amount: service.price, currency: service.currency },
        answers: this.#answers(draft, this.locale),
      },
      this.#d.business,
      this.locale,
    );
    await this.#propose(action, lines(html`<b>${this.#t.confirmCreate}</b>`, card), `b:d:${key}:${compactDate(draft.date!)}`);
  }

  // --- Вопросы организации ---

  /** Задаёт первый вопрос без ответа. false: всё уже выяснено. */
  async #askNextQuestion(draft: Draft): Promise<boolean> {
    const next = this.#d.business.config.questions.find((q) => draft.answers?.[q.id] === undefined);
    if (!next) return false;
    draft.asking = next.id;
    await this.#ask(next);
    return true;
  }

  async #ask(question: Question, problem?: string): Promise<void> {
    const t = this.#t;
    const text = html`✏️ <b>${question.text[this.locale] ?? question.text.ru!}</b>`;
    if (question.type === "phone") {
      // Кнопку «поделиться номером» Telegram разрешает только под полем ввода, поэтому это всегда новое сообщение.
      const others = [...(question.required ? [] : [t.skip]), t.toMenu];
      this.#editId = null;
      this.#phrase = null;
      this.#shown.push(await this.#d.telegram.askContact(this.#chatId, lines(text, problem ?? t.phonePrompt), t.sharePhone, others));
      this.#conv.keyboardShown = true;
      return;
    }
    await this.#reply(lines(text, html`<i>${t.answerPrompt}</i>`), [...(question.required ? [] : [[btn(t.skip, "q")]]), this.#menuRow()]);
  }

  /** text = null: клиент нажал «Пропустить». */
  async #onAnswer(draft: Draft | null, text: string | null): Promise<void> {
    const question = this.#d.business.config.questions.find((q) => q.id === draft?.asking);
    // Вопрос могли удалить, пока клиент отвечал, или кнопка осталась от старого сообщения.
    if (!draft || !question) return this.#advance();
    if (text === null && question.required) return this.#advance();
    if (text !== null && question.type === "phone" && !/^\+?\d{9,15}$/.test(text.replace(/[\s().-]/g, ""))) {
      return this.#ask(question, this.#t.badPhone);
    }
    draft.answers = { ...draft.answers, [question.id]: text?.slice(0, 300) ?? null };
    draft.asking = null;
    return this.#advance();
  }

  #answers(draft: Draft, locale: Locale): Answer[] {
    return this.#d.business.config.questions.flatMap((q) => {
      const answer = draft.answers?.[q.id];
      return answer ? [{ question: q.text[locale] ?? q.text.ru!, answer }] : [];
    });
  }

  async #advanceExisting(draft: Draft): Promise<void> {
    const all = await this.#d.repo.activeBookings(this.#client.id, this.#d.now);
    if (all.length === 0) {
      this.#conv.draft = null;
      return this.#reply(this.#t.noBookings, [[btn(this.#t.book, "m:book", "primary")], this.#menuRow()]);
    }

    const booking = this.#findBooking(all, draft);
    const scope = draft.intent === "reschedule" ? "r" : "c";
    if (!booking) {
      return this.#reply(scope === "r" ? this.#t.chooseBookingMove : this.#t.chooseBookingCancel, [
        ...all.map((b) => [btn(bookingLine(b, this.#d.business, this.locale), `${scope}:s:${b.id}`)]),
        this.#menuRow(),
      ]);
    }
    draft.bookingId = booking.id;
    if (!this.#d.scheduling.canChange(draft.intent === "cancel" ? "cancel" : "reschedule", booking)) return this.#changeClosed();

    const card = (startAt: number) =>
      bookingCard(
        { service: serviceName(booking, this.locale), startAt, endAt: startAt + booking.end_at - booking.start_at, staff: booking.staff_name },
        this.#d.business,
        this.locale,
      );
    if (draft.intent === "cancel") {
      return this.#propose({ kind: "cancel", bookingId: booking.id }, lines(html`<b>${this.#t.confirmCancel}</b>`, card(booking.start_at)));
    }

    // Специалист и услуга при переносе сохраняются.
    const staff = await this.#d.repo.staffForService(booking.service_id);
    const staffIds = staff.filter((s) => s.id === booking.staff_id).map((s) => s.id);
    const duration = (booking.end_at - booking.start_at) / 60;
    const slot = await this.#pickSlot(
      draft,
      staffIds,
      duration,
      {
        date: (d) => `r:d:${booking.id}:${compactDate(d)}`,
        time: (s) => `r:t:${booking.id}:${s.start}`,
        otherDay: `r:x:${booking.id}`,
      },
      booking,
    );
    if (!slot) return;
    await this.#propose(
      { kind: "reschedule", bookingId: booking.id, startAt: slot.start },
      lines(html`<b>${this.#t.confirmMove(dateTime(booking.start_at, this.#d.business, this.locale))}</b>`, card(slot.start)),
      `r:d:${booking.id}:${compactDate(draft.date!)}`,
    );
  }

  /** Выбирает запись сам, только если под описание подходит ровно одна. */
  #findBooking(all: Booking[], draft: Draft): Booking | null {
    if (draft.bookingId) return all.find((b) => b.id === draft.bookingId) ?? null;
    // При отмене модель может записать день записи и в date, и в current_booking_date.
    const day = draft.currentBookingDate ?? (draft.intent === "cancel" ? draft.date : null);
    const matching = all.filter(
      (b) =>
        (!draft.serviceId || b.service_id === draft.serviceId) &&
        (!draft.staffId || b.staff_id === draft.staffId) &&
        (!day || toLocal(b.start_at, this.#d.business.timezone).date === day),
    );
    return matching.length === 1 ? matching[0]! : null;
  }

  /** Возвращает выбранный свободный интервал или показывает выбор дня либо времени и возвращает null. */
  async #pickSlot(
    draft: Draft,
    staffIds: number[],
    durationMin: number,
    data: { date: (date: string) => string; time: (slot: Slot) => string; otherDay: string },
    moving?: Booking,
  ): Promise<Slot | null> {
    const { scheduling, business } = this.#d;
    const date = draft.date && isValidDate(draft.date) ? draft.date : null;
    const slots = date
      ? (await scheduling.daySlots(staffIds, durationMin, date, moving?.id)).filter((s) => s.start !== moving?.start_at)
      : [];

    if (!date || slots.length === 0) {
      const days = await scheduling.allDays(staffIds, durationMin, moving?.id);
      if (days.size === 0) {
        await this.#reply(this.#t.noSlots, [[btn(this.#t.operator, "m:op")], this.#menuRow()]);
        return null;
      }
      const text = date ? this.#t.noSlotsOnDate(shortDate(date, this.locale)) : this.#t.chooseDate;
      const today = scheduling.today();
      const name = (d: string) => (d === today ? this.#t.today : d === addDays(today, 1) ? this.#t.tomorrow : shortDate(d, this.locale));
      const dayButtons = [...days.keys()].map((d) => btn(name(d), data.date(d)));
      await this.#reply(html`📅 <b>${text}</b>`, [...rows(dayButtons, 3), this.#menuRow()]);
      return null;
    }

    const minutesOf = (s: Slot) => toLocal(s.start, business.timezone).minutes;
    if (draft.time != null) {
      const exact = slots.find((s) => minutesOf(s) === draft.time);
      if (exact) return exact;
    }
    const inRange = slots.filter(
      (s) => minutesOf(s) >= (draft.timeFrom ?? 0) && minutesOf(s) < (draft.timeTo ?? 24 * 60),
    );
    const shown = (inRange.length > 0 ? inRange : slots).slice(0, MAX_TIME_BUTTONS);
    const text =
      draft.time != null ? this.#t.timeBusy(formatMinutes(draft.time)) : this.#t.chooseTime(longDate(date, this.locale));
    await this.#reply(html`🕒 <b>${text}</b>`, [
      ...rows(shown.map((s) => btn(formatMinutes(minutesOf(s)), data.time(s))), 4),
      [btn(this.#t.back, data.otherDay), ...this.#menuRow()],
    ]);
    return null;
  }

  // --- Подтверждение ---

  /** otherTime: кнопка возврата к выбору времени в тот же день. */
  async #propose(action: PendingAction, text: Html, otherTime?: string): Promise<void> {
    const id = await this.#d.repo.createPending(this.#client.id, action, this.#d.now, CONFIRM_TTL);
    const yes = action.kind === "cancel" ? btn(this.#t.yesCancel, `ok:${id}`, "danger") : btn(this.#t.yes, `ok:${id}`, "success");
    await this.#reply(text, [[yes], [...(otherTime ? [btn(this.#t.otherTime, otherTime)] : []), btn(this.#t.no, "no")]]);
  }

  async #decline(): Promise<void> {
    await this.#d.repo.dropPending(this.#client.id, this.#d.now);
    this.#conv.draft = null;
    await this.#reply(this.#t.declined, [this.#menuRow()]);
  }

  async #confirm(pendingId: string): Promise<void> {
    const { repo, scheduling, now } = this.#d;
    const action = await repo.consumePending(pendingId, this.#client.id, now);
    if (!action) return this.#reply(this.#t.expired, this.#menuKeyboard());

    let outcome: BookingOutcome = "not_found";
    let booking: Booking | undefined;
    if (action.kind === "create") {
      outcome = await scheduling.create(this.#client.id, action);
      booking = (await repo.activeBookings(this.#client.id, now)).find((b) => b.start_at === action.startAt);
    } else {
      booking = (await repo.activeBookings(this.#client.id, now)).find((b) => b.id === action.bookingId);
      if (booking && action.kind === "cancel") outcome = await scheduling.cancel(this.#client.id, booking);
      else if (booking && action.kind === "reschedule") {
        outcome = await scheduling.reschedule(this.#client.id, booking, action.startAt);
        booking = { ...booking, start_at: action.startAt, end_at: action.startAt + booking.end_at - booking.start_at };
      }
    }

    switch (outcome) {
      case "ok":
        this.#conv.draft = null;
        return this.#receipt(action.kind, booking!);
      case "slot_taken":
        return this.#offerOtherTime(action);
      case "changed":
        this.#conv.draft = null;
        return this.#reply(this.#t.changed, this.#menuKeyboard());
      case "closed":
        return this.#changeClosed();
      case "client_overlap":
        return this.#reply(this.#t.clientOverlap, this.#menuKeyboard());
      case "limit":
        return this.#reply(this.#t.limit, this.#menuKeyboard());
      case "not_found":
        return this.#reply(this.#t.notFound, this.#menuKeyboard());
    }
  }

  /** Итог остаётся в переписке, чтобы к нему можно было вернуться. */
  async #receipt(kind: PendingAction["kind"], b: Booking): Promise<void> {
    const { business, telegram } = this.#d;
    const t = this.#t;
    const card = bookingCard(
      { service: serviceName(b, this.locale), startAt: b.start_at, endAt: b.end_at, staff: b.staff_name, price: { amount: b.price, currency: b.currency } },
      business,
      this.locale,
    );
    if (kind === "cancel") return this.#reply(lines(html`🗑 <b>${t.cancelled}</b>`, card), [[btn(t.book, "m:book")]], true);

    // Новые приложения покажут «через 2 дня» и сами обновят, старые: дату внутри.
    const when = html`⏳ ${t.visit} <tg-time unix="${b.start_at}" format="r">${dateTime(b.start_at, business, this.locale)}</tg-time>`;
    const title = kind === "create" ? html`🎉 <b>${t.created}</b>` : html`✅ <b>${t.moved}</b>`;
    const text = lines(title, card, when, business.address && `📍 ${business.address}`);
    const keyboard: Keyboard = [
      ...(business.address ? [[{ text: t.openMap, url: mapUrl(business.name, business.address) }]] : []),
      [btn(t.my, "m:my"), ...this.#menuRow()],
    ];
    if (kind !== "create") return this.#reply(text, keyboard, true);
    // Конфетти бывают только у нового сообщения, поэтому предложение не заменяем, а убираем.
    this.#editId = null;
    this.#phrase = null;
    this.#kept.push(await telegram.celebrate(this.#chatId, text, keyboard));
  }

  async #changeClosed(): Promise<void> {
    this.#conv.draft = null;
    await this.#reply(this.#t.changeClosed, [[btn(this.#t.operator, "m:op")], this.#menuRow()]);
  }

  async #offerOtherTime(action: PendingAction): Promise<void> {
    if (action.kind === "cancel") return;
    await this.#reply(this.#t.slotTaken);
    const { date } = toLocal(action.startAt, this.#d.business.timezone);
    this.#conv.draft =
      action.kind === "create"
        ? { intent: "book", serviceId: action.serviceId, staffId: null, date, answers: this.#conv.draft?.answers }
        : { intent: "reschedule", bookingId: action.bookingId, date };
    await this.#advance();
  }

  // --- Экраны ---

  #menuRow(): Button[] {
    return [btn(this.#t.toMenu, "m:menu")];
  }

  #menuKeyboard(): Keyboard {
    const t = this.#t;
    return [
      [btn(t.book, "m:book", "primary")],
      [btn(t.my, "m:my"), btn(t.services, "m:svc")],
      [btn(t.info, "m:info"), btn(t.operator, "m:op")],
      [btn(t.language, "m:lang")],
    ];
  }

  #languageKeyboard(): Keyboard {
    return rows([btn("Русский", "l:ru"), btn("Қазақша", "l:kk"), btn("O‘zbekcha", "l:uz"), btn("English", "l:en")], 2);
  }

  async #askService(): Promise<void> {
    const services = await this.#d.repo.services();
    if (services.length === 0) return this.#reply(this.#t.noServices, this.#menuKeyboard());
    const buttons = services
      .slice(0, 90)
      .map((s) => [btn(`${serviceName(s, this.locale)} · ${price(s.price, s.currency, this.locale)}`, `b:s:${s.id}`)]);
    await this.#reply(html`<b>${this.#t.chooseService}</b>`, [...buttons, this.#menuRow()]);
  }

  async #showServices(serviceId: number | null): Promise<void> {
    const all = await this.#d.repo.services();
    const services = serviceId ? all.filter((s) => s.id === serviceId) : all;
    if (services.length === 0) return this.#reply(this.#t.noServices, this.#menuKeyboard());
    const line = (s: Service) =>
      html`<b>${serviceName(s, this.locale)}</b>\n${price(s.price, s.currency, this.locale)} · ${s.duration_min} ${this.#t.minutes}`;
    const bookButton = btn(this.#t.book, services.length === 1 ? `b:s:${services[0]!.id}` : "m:book", "primary");
    // Длинный прайс сворачивается, остаётся видно начало.
    const list = lines(...services.flatMap((s, i) => (i === 0 ? [line(s)] : ["", line(s)])));
    await this.#reply(services.length > 4 ? html`<blockquote expandable>${list}</blockquote>` : html`<blockquote>${list}</blockquote>`, [
      [bookButton],
      this.#menuRow(),
    ]);
  }

  async #showInfo(): Promise<void> {
    const { name, address, phone } = this.#d.business;
    await this.#reply(lines(html`<b>${name}</b>`, address && `📍 ${address}`, phone && `☎️ ${phone}`), [
      ...(address ? [[{ text: this.#t.openMap, url: mapUrl(name, address) }]] : []),
      ...(phone ? [[{ text: this.#t.copyPhone, copy_text: { text: phone } }]] : []),
      [btn(this.#t.book, "m:book", "primary")],
      this.#menuRow(),
    ]);
  }

  async #showBookings(): Promise<void> {
    const bookings = await this.#d.repo.activeBookings(this.#client.id, this.#d.now);
    if (bookings.length === 0) return this.#reply(this.#t.noBookings, [[btn(this.#t.book, "m:book", "primary")], this.#menuRow()]);
    const number = (i: number) => (bookings.length > 1 ? `${i + 1}. ` : "");
    const cards = bookings.map((b, i) =>
      bookingCard(
        { service: number(i) + serviceName(b, this.locale), startAt: b.start_at, endAt: b.end_at, staff: b.staff_name },
        this.#d.business,
        this.locale,
      ),
    );
    const buttons = bookings
      .map((b, i) => [
        ...(this.#d.scheduling.canChange("reschedule", b) ? [btn(number(i) + this.#t.move, `r:x:${b.id}`)] : []),
        ...(this.#d.scheduling.canChange("cancel", b) ? [btn(number(i) + this.#t.cancel, `c:x:${b.id}`)] : []),
      ])
      .filter((row) => row.length > 0);
    await this.#reply(lines(html`<b>${this.#t.yourBookings}</b>`, ...cards), [...buttons, this.#menuRow()]);
  }

  // --- Оператор ---

  async #callOperator(text: string | null): Promise<void> {
    if (!(await this.#forwardToOperator(text ?? "(клиент нажал кнопку «Оператор»)"))) return this.#operatorUnavailable();
    this.#conv.operatorUntil = this.#d.now + OPERATOR_TTL;
    await this.#d.repo.bumpStats(this.#d.scheduling.today(), ["operator"]);
    await this.#reply(this.#t.operatorCalled, [[btn(this.#t.backToBot, "m:bot")]]);
  }

  async #forwardToOperator(text: string): Promise<boolean> {
    const { business, telegram, repo, now, env } = this.#d;
    if (!business.operator_chat_id) return false;
    try {
      const messageId = await telegram.send(
        business.operator_chat_id,
        lines(
          html`💬 <b>${this.#client.name ?? "Без имени"}</b> (${this.locale})`,
          html`<blockquote>${text}</blockquote>`,
          html`<i>Ответьте на это сообщение, чтобы написать клиенту. /close в ответе завершает диалог.</i>`,
        ),
      );
      await repo.linkOperatorMessage(messageId, this.#client.id, now);
      return true;
    } catch (error) {
      await logError(env.DB, now, business.id, "operator_forward_failed", error);
      return false;
    }
  }

  async #operatorUnavailable(): Promise<void> {
    this.#conv.operatorUntil = 0;
    await this.#reply(this.#t.operatorUnavailable(this.#d.business.phone), this.#menuKeyboard());
  }
}
