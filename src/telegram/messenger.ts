import type { Api } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";

export type Button = InlineKeyboardButton.CallbackButton;
export type Keyboard = Button[][];

/** Отправка сообщений поверх grammY. Разметка не включается: тексты уходят как есть. */
export class Messenger {
  readonly #api: Api;
  constructor(api: Api) {
    this.#api = api;
  }

  async send(chatId: number, text: string, keyboard?: Keyboard): Promise<number> {
    const options = keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {};
    return (await this.#api.sendMessage(chatId, text.slice(0, 4096), options)).message_id;
  }

  /** Заменяет сообщение с кнопками; если это невозможно (например, оно устарело), отправляет новое. */
  async edit(chatId: number, messageId: number, text: string, keyboard: Keyboard = []): Promise<void> {
    try {
      await this.#api.editMessageText(chatId, messageId, text.slice(0, 4096), {
        reply_markup: { inline_keyboard: keyboard },
      });
    } catch {
      await this.send(chatId, text, keyboard);
    }
  }

  /** Сбой этих вызовов не должен прерывать обработку. */
  async typing(chatId: number): Promise<void> {
    await this.#api.sendChatAction(chatId, "typing").catch(() => undefined);
  }
  async trySend(chatId: number, text: string): Promise<void> {
    await this.send(chatId, text).catch(() => undefined);
  }
}
