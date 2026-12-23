import type { Api } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import { html, type Text, toHtml } from "./html.ts";

export type Button = InlineKeyboardButton.CallbackButton | InlineKeyboardButton.UrlButton | InlineKeyboardButton.CopyTextButtonButton;
export type Keyboard = Button[][];

const HTML = { parse_mode: "HTML" } as const;
/** Telegram считает 4096 знаков без разметки. Длинными бывают только обычные тексты, их и укорачиваем. */
const fit = (text: Text) => toHtml(typeof text === "string" ? text.slice(0, 4096) : text);

/** Хлопушка с конфетти из набора эффектов Telegram. */
const CONFETTI = "5046509860389126442";

/** Отправка сообщений поверх grammY. */
export class Messenger {
  readonly #api: Api;
  constructor(api: Api) {
    this.#api = api;
  }

  async send(chatId: number, text: Text, keyboard?: Keyboard): Promise<number> {
    const options = keyboard ? { ...HTML, reply_markup: { inline_keyboard: keyboard } } : HTML;
    return (await this.#api.sendMessage(chatId, fit(text), options)).message_id;
  }

  /** Сообщение с конфетти. Эффект необязателен: если Telegram его не примет, уйдёт обычное сообщение. */
  async celebrate(chatId: number, text: Text, keyboard: Keyboard): Promise<number> {
    try {
      const options = { ...HTML, reply_markup: { inline_keyboard: keyboard }, message_effect_id: CONFETTI };
      return (await this.#api.sendMessage(chatId, fit(text), options)).message_id;
    } catch {
      return this.send(chatId, text, keyboard);
    }
  }

  /** Заменяет сообщение и возвращает его id. Если заменить нельзя (оно устарело), отправляет новое. */
  async edit(chatId: number, messageId: number, text: Text, keyboard: Keyboard = []): Promise<number> {
    try {
      await this.#api.editMessageText(chatId, messageId, fit(text), { ...HTML, reply_markup: { inline_keyboard: keyboard } });
      return messageId;
    } catch {
      return this.send(chatId, text, keyboard);
    }
  }

  /** Просит номер кнопкой Telegram. Она живёт под полем ввода, а не под сообщением. */
  async askContact(chatId: number, text: Text, share: string, others: string[]): Promise<number> {
    const message = await this.#api.sendMessage(chatId, fit(text), {
      ...HTML,
      reply_markup: {
        keyboard: [[{ text: share, request_contact: true, style: "primary" }], ...(others.length > 0 ? [others.map((o) => ({ text: o }))] : [])],
        resize_keyboard: true,
        input_field_placeholder: "+7 701 123 45 67",
      },
    });
    return message.message_id;
  }

  /** Убрать кнопки под полем ввода можно только новым сообщением. Его потом удаляем. */
  async hideKeyboard(chatId: number): Promise<number> {
    return (await this.#api.sendMessage(chatId, "👌", { reply_markup: { remove_keyboard: true } })).message_id;
  }

  // Сбой этих вызовов не должен прерывать обработку.

  /** Telegram не даёт удалять сообщения старше двух суток, такие просто остаются. */
  async remove(chatId: number, messageIds: number[]): Promise<void> {
    if (messageIds.length > 0) await this.#api.deleteMessages(chatId, messageIds).catch(() => undefined);
  }
  /** Временный анимированный статус. Старые приложения его не показывают, для них остаётся «печатает…». */
  async think(chatId: number, draftId: number, phrase: string): Promise<void> {
    await this.#api
      .sendRichMessageDraft(chatId, draftId, { html: toHtml(html`<tg-thinking>${phrase}</tg-thinking>`) })
      .catch(() => undefined);
  }
  /** Реакция вместо отдельного сообщения. false: поставить не удалось. */
  async react(chatId: number, messageId: number, emoji: "👀"): Promise<boolean> {
    return this.#api.setMessageReaction(chatId, messageId, [{ type: "emoji", emoji }]).then(() => true, () => false);
  }
  async typing(chatId: number): Promise<void> {
    await this.#api.sendChatAction(chatId, "typing").catch(() => undefined);
  }
  async trySend(chatId: number, text: Text): Promise<void> {
    await this.send(chatId, text).catch(() => undefined);
  }
}
