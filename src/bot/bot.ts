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
import type { BookingOutcome, Scheduling } from "../domain/scheduling.ts";
import type { Slot } from "../domain/slots.ts";
import { formatMinutes, isValidDate, toLocal, weekday } from "../domain/time.ts";
import type { Env } from "../env.ts";
import { logError } from "../log.ts";
import { LOCALES, type LanguageModel, type Locale, type NluRequest, type Understanding } from "../nlu/types.ts";
import { detectLanguage } from "../nlu/rules.ts";
import { understand } from "../nlu/understander.ts";
import { businessCacheKey } from "../telegram/connection.ts";
import type { Button, Keyboard, Messenger } from "../telegram/messenger.ts";
import { bookingLine, dateTime, price, serviceName, shortDate, textsFor, yesOrNo } from "./i18n.ts";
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
  now: number;
}

const btn = (text: string, callback_data: string): Button => ({ text, callback_data });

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
  dm.on("message:text", (ctx) => ctx.session.onText(ctx.message.text));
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
    else await telegram.send(client.telegram_user_id, `${t.operatorReply} ${text}`, [[btn(t.backToBot, "m:bot")]]);
  } catch (error) {
    await logError(deps.env.DB, now, business.id, "operator_reply_failed", error);
    await telegram.trySend(chatId, "Сообщение клиенту не доставлено.");
  }
  return true;
}

/** Обработка одного обновления одного клиента. */
class Session {
  readonly #d: BotDeps;
  readonly #client: Client;
  readonly #conv: Conversation;
  readonly #chatId: number;
  /** сообщение с кнопками, которое надо заменить, а не дублировать */
  #editId: number | null = null;
  locale: Locale;

  constructor(deps: BotDeps, client: Client, conversation: Conversation, languageCode: string | undefined, chatId: number) {
    this.#d = deps;
    this.#client = client;
    this.#conv = conversation;
    this.#chatId = chatId;
    const telegramLocale = LOCALES.find((l) => l === languageCode?.slice(0, 2));
    this.locale = client.locale ?? telegramLocale ?? deps.business.default_locale;
  }

  get #t() {
    return textsFor(this.#d.business, this.locale);
  }

  async #reply(text: string, keyboard?: Keyboard): Promise<void> {
    if (this.#editId !== null) {
      const id = this.#editId;
      this.#editId = null;
      await this.#d.telegram.edit(this.#chatId, id, text, keyboard);
    } else {
      await this.#d.telegram.send(this.#chatId, text, keyboard);
    }
  }

  // --- Входящие события ---

  async start(): Promise<void> {
    this.#conv.operatorUntil = 0;
    this.#conv.draft = null;
    return this.#client.locale
      ? this.#reply(this.#t.hello(this.#d.business.name), this.#menuKeyboard())
      : this.chooseLanguage();
  }

  async chooseLanguage(): Promise<void> {
    await this.#reply(this.#t.chooseLanguage, this.#languageKeyboard());
  }

  async showMenu(): Promise<void> {
    await this.#reply(this.#t.menu, this.#menuKeyboard());
  }

  async onUnsupported(): Promise<void> {
    await this.#reply(this.#t.textOnly, this.#menuKeyboard());
  }

  async onText(raw: string): Promise<void> {
    const text = raw.trim();
    if (this.#conv.operatorUntil > this.#d.now) {
      await this.#switchLocale(detectLanguage(text));
      return (await this.#forwardToOperator(text))
        ? this.#reply(this.#t.operatorForwarded, [[btn(this.#t.backToBot, "m:bot")]])
        : this.#operatorUnavailable();
    }

    // Ответ на вопрос организации. В модель он не уходит: здесь бывают телефоны и имена.
    if (this.#conv.draft?.asking) return this.#onAnswer(this.#conv.draft, text);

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
    await this.#d.telegram.typing(this.#chatId);
    const { result, degraded } = await understand(
      { ...this.#d, businessId: this.#d.business.id },
      this.#client.id,
      await this.#nluRequest(text),
    );

    await this.#switchLocale(result.language);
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
        return this.showMenu();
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
    this.#editId = messageId;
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
        return this.#reply(this.#t.hello(this.#d.business.name), this.#menuKeyboard());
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
      return this.#reply(this.#t.chooseStaff, [
        [btn(this.#t.anyStaff, `b:w:${service.id}:0`)],
        ...rows(staff.map((s) => btn(s.name, `b:w:${service.id}:${s.id}`)), 2),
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
    const staffName = staff.find((s) => s.id === slot.staffId)!.name;
    await this.#propose(
      action,
      [
        this.#t.confirmCreate,
        serviceName(service, this.locale),
        dateTime(slot.start, this.#d.business, this.locale),
        `${staffName} · ${service.duration_min} ${this.#t.minutes} · ${price(service.price, service.currency)}`,
        ...this.#answers(draft, this.locale).map((a) => `${a.question} ${a.answer}`),
      ].join("\n"),
    );
  }

  // --- Вопросы организации ---

  /** Задаёт первый вопрос без ответа. false: всё уже выяснено. */
  async #askNextQuestion(draft: Draft): Promise<boolean> {
    const next = this.#d.business.config.questions.find((q) => draft.answers?.[q.id] === undefined);
    if (!next) return false;
    draft.asking = next.id;
    await this.#reply(`${next.text[this.locale] ?? next.text.ru}\n${this.#t.answerPrompt}`, [
      ...(next.required ? [] : [[btn(this.#t.skip, "q")]]),
      this.#menuRow(),
    ]);
    return true;
  }

  /** text = null: клиент нажал «Пропустить». */
  async #onAnswer(draft: Draft | null, text: string | null): Promise<void> {
    const question = this.#d.business.config.questions.find((q) => q.id === draft?.asking);
    // Вопрос могли удалить, пока клиент отвечал, или кнопка осталась от старого сообщения.
    if (!draft || !question) return this.#advance();
    if (text === null && question.required) return this.#advance();
    if (text !== null && question.type === "phone" && !/^\+?\d{9,15}$/.test(text.replace(/[\s().-]/g, ""))) {
      return this.#reply(this.#t.badPhone, [this.#menuRow()]);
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
      return this.#reply(this.#t.noBookings, this.#menuKeyboard());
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

    if (draft.intent === "cancel") {
      return this.#propose(
        { kind: "cancel", bookingId: booking.id },
        `${this.#t.confirmCancel}\n${bookingLine(booking, this.#d.business, this.locale)}`,
      );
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
      [
        this.#t.confirmMove(dateTime(booking.start_at, this.#d.business, this.locale)),
        `→ ${dateTime(slot.start, this.#d.business, this.locale)}`,
        `${serviceName(booking, this.locale)} · ${booking.staff_name}`,
      ].join("\n"),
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
      const dayButtons = [...days.keys()].map((d) => btn(shortDate(d, this.locale), data.date(d)));
      await this.#reply(text, [...rows(dayButtons, 4), this.#menuRow()]);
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
      draft.time != null ? this.#t.timeBusy(formatMinutes(draft.time)) : this.#t.chooseTime(shortDate(date, this.locale));
    await this.#reply(text, [
      ...rows(shown.map((s) => btn(formatMinutes(minutesOf(s)), data.time(s))), 4),
      [btn(this.#t.back, data.otherDay), ...this.#menuRow()],
    ]);
    return null;
  }

  // --- Подтверждение ---

  async #propose(action: PendingAction, text: string): Promise<void> {
    const id = await this.#d.repo.createPending(this.#client.id, action, this.#d.now, CONFIRM_TTL);
    await this.#reply(text, [[btn(this.#t.yes, `ok:${id}`), btn(this.#t.no, "no")]]);
  }

  async #decline(): Promise<void> {
    await this.#d.repo.dropPending(this.#client.id, this.#d.now);
    this.#conv.draft = null;
    await this.#reply(this.#t.declined, this.#menuKeyboard());
  }

  async #confirm(pendingId: string): Promise<void> {
    const { repo, scheduling, business, now } = this.#d;
    const action = await repo.consumePending(pendingId, this.#client.id, now);
    if (!action) return this.#reply(this.#t.expired, this.#menuKeyboard());

    let outcome: BookingOutcome = "not_found";
    let details = "";
    if (action.kind === "create") {
      outcome = await scheduling.create(this.#client.id, action);
      const created = (await repo.activeBookings(this.#client.id, now)).find((b) => b.start_at === action.startAt);
      if (created) details = `\n${bookingLine(created, business, this.locale)}`;
    } else {
      const booking = (await repo.activeBookings(this.#client.id, now)).find((b) => b.id === action.bookingId);
      if (booking && action.kind === "cancel") {
        outcome = await scheduling.cancel(this.#client.id, booking);
        details = `\n${bookingLine(booking, business, this.locale)}`;
      } else if (booking && action.kind === "reschedule") {
        outcome = await scheduling.reschedule(this.#client.id, booking, action.startAt);
        details = `\n${bookingLine({ ...booking, start_at: action.startAt }, business, this.locale)}`;
      }
    }

    switch (outcome) {
      case "ok": {
        this.#conv.draft = null;
        const done = { create: this.#t.created, reschedule: this.#t.moved, cancel: this.#t.cancelled }[action.kind];
        return this.#reply(done + details, this.#menuKeyboard());
      }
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
      [btn(t.book, "m:book"), btn(t.my, "m:my")],
      [btn(t.services, "m:svc"), btn(t.info, "m:info")],
      [btn(t.operator, "m:op"), btn(t.language, "m:lang")],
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
      .map((s) => [btn(`${serviceName(s, this.locale)} · ${price(s.price, s.currency)}`, `b:s:${s.id}`)]);
    await this.#reply(this.#t.chooseService, [...buttons, this.#menuRow()]);
  }

  async #showServices(serviceId: number | null): Promise<void> {
    const all = await this.#d.repo.services();
    const services = serviceId ? all.filter((s) => s.id === serviceId) : all;
    if (services.length === 0) return this.#reply(this.#t.noServices, this.#menuKeyboard());
    const line = (s: Service) =>
      `${serviceName(s, this.locale)}: ${price(s.price, s.currency)}, ${s.duration_min} ${this.#t.minutes}`;
    const bookButton = services.length === 1 ? btn(this.#t.book, `b:s:${services[0]!.id}`) : btn(this.#t.book, "m:book");
    await this.#reply(services.map(line).join("\n"), [[bookButton], this.#menuRow()]);
  }

  async #showInfo(): Promise<void> {
    const { name, address, phone } = this.#d.business;
    await this.#reply([name, address, phone].filter(Boolean).join("\n"), this.#menuKeyboard());
  }

  async #showBookings(): Promise<void> {
    const bookings = await this.#d.repo.activeBookings(this.#client.id, this.#d.now);
    if (bookings.length === 0) return this.#reply(this.#t.noBookings, this.#menuKeyboard());
    const lines = bookings.map((b, i) => `${i + 1}. ${bookingLine(b, this.#d.business, this.locale)}`);
    const buttons = bookings
      .map((b, i) => [
        ...(this.#d.scheduling.canChange("reschedule", b) ? [btn(`${i + 1}. ${this.#t.move}`, `r:x:${b.id}`)] : []),
        ...(this.#d.scheduling.canChange("cancel", b) ? [btn(`${i + 1}. ${this.#t.cancel}`, `c:x:${b.id}`)] : []),
      ])
      .filter((row) => row.length > 0);
    await this.#reply([this.#t.yourBookings, ...lines].join("\n"), [...buttons, this.#menuRow()]);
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
        `Клиент ${this.#client.name ?? "без имени"} (${this.locale}):\n${text}\n\nОтветьте на это сообщение, чтобы написать клиенту. /close в ответе завершает диалог.`,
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
