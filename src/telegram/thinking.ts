import type { Messenger } from "./messenger.ts";

/** Когда показать каждую следующую фразу. Быстрый ответ успевает раньше первой, и статус не мелькает. */
const DELAYS_MS = [450, 2500, 6000];

/** Показывает анимированный статус, пока идёт работа, и убирает его до того, как бот ответит. */
export async function withThinking<T>(telegram: Messenger, chatId: number, phrases: readonly string[], work: Promise<T>): Promise<T> {
  // Изменения черновика с одним номером Telegram показывает плавно.
  const draftId = Math.floor(Math.random() * 1_000_000_000) + 1;
  let sending: Promise<void> = Promise.resolve();
  const timers = phrases.slice(0, DELAYS_MS.length).map((phrase, i) =>
    setTimeout(() => {
      sending = sending.then(() => telegram.think(chatId, draftId, phrase));
    }, DELAYS_MS[i]),
  );
  try {
    return await work;
  } finally {
    for (const timer of timers) clearTimeout(timer);
    // Статус, отправленный последним, не должен прийти после ответа.
    await sending;
  }
}
