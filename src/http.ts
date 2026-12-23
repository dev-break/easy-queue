import type { Env } from "./env.ts";

// Обёртка нужна: глобальный fetch в Workers нельзя вызывать как метод чужого объекта.
export const workerFetch: typeof fetch = (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init);

/**
 * Публичный адрес воркера. В Cloudflare он виден из запроса, а за прокси своего сервера
 * запрос приходит по http, поэтому там адрес задаёт PUBLIC_URL.
 */
export function publicOrigin(c: { env: Env; req: { url: string } }): string {
  const configured = c.env.PUBLIC_URL?.split(",")[0]?.trim();
  return new URL(configured || c.req.url).origin;
}
