import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Env } from "../env.ts";
import { publicOrigin } from "../http.ts";

const COOKIE = "eq_session";
const SESSION_SECONDS = 14 * 86_400;
const MIN_ROOT_KEY = 24;

export interface Principal {
  label: string;
  /** null: администратор платформы */
  businessId: string | null;
}

export type AdminEnv = { Bindings: Env; Variables: { principal: Principal; now: number } };

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Ключ из секрета ADMIN_KEY. Короткий ключ не принимается: его можно подобрать. */
async function rootHash(env: Env): Promise<string | null> {
  return env.ADMIN_KEY && env.ADMIN_KEY.length >= MIN_ROOT_KEY ? sha256(env.ADMIN_KEY) : null;
}

async function principalByKeyHash(env: Env, hash: string): Promise<Principal | null> {
  if (hash === (await rootHash(env))) return { label: "Главный администратор", businessId: null };
  const row = await env.DB.prepare("SELECT label, business_id FROM admin_keys WHERE key_hash = ? AND revoked_at IS NULL")
    .bind(hash)
    .first<{ label: string; business_id: string | null }>();
  return row && { label: row.label, businessId: row.business_id };
}

export async function login(c: Context<AdminEnv>, key: string): Promise<Principal | null> {
  // Сравниваются хэши, а сами ключи случайные и длинные, поэтому время ответа ничего не выдаёт.
  const hash = await sha256(key.trim());
  const principal = await principalByKeyHash(c.env, hash);
  if (!principal) return null;
  const token = randomToken();
  const now = c.get("now");
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO admin_sessions (token_hash, key_hash, expires_at) VALUES (?, ?, ?)").bind(
      await sha256(token),
      hash,
      now + SESSION_SECONDS,
    ),
    c.env.DB.prepare("UPDATE admin_keys SET last_used_at = ? WHERE key_hash = ?").bind(now, hash),
  ]);
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: "Strict",
    secure: publicOrigin(c).startsWith("https:"),
    path: "/api",
    maxAge: SESSION_SECONDS,
  });
  return principal;
}

export async function logout(c: Context<AdminEnv>): Promise<void> {
  const token = getCookie(c, COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  deleteCookie(c, COOKIE, { path: "/api" });
}

export const requireSession: MiddlewareHandler<AdminEnv> = async (c, next) => {
  const token = getCookie(c, COOKIE);
  const session =
    token &&
    (await c.env.DB.prepare("SELECT key_hash FROM admin_sessions WHERE token_hash = ? AND expires_at > ?")
      .bind(await sha256(token), c.get("now"))
      .first<{ key_hash: string }>());
  // Ключ проверяется на каждом запросе: после отзыва сеанс не работает.
  const principal = session && (await principalByKeyHash(c.env, session.key_hash));
  if (!principal) return c.json({ error: "Войдите в админку" }, 401);
  c.set("principal", principal);
  await next();
};

export const requirePlatform: MiddlewareHandler<AdminEnv> = async (c, next) => {
  if (c.get("principal").businessId !== null) return c.json({ error: "Доступно только администратору платформы" }, 403);
  await next();
};

/** Организация видит только себя. Чужой и несуществующий id отвечают одинаково. */
export const requireBusiness: MiddlewareHandler<AdminEnv> = async (c, next) => {
  const id = c.req.param("business");
  const own = c.get("principal").businessId;
  const allowed =
    (own === null || own === id) &&
    (await c.env.DB.prepare("SELECT 1 FROM businesses WHERE id = ?").bind(id ?? "").first());
  if (!allowed) return c.json({ error: "Организация не найдена" }, 404);
  await next();
};

/** Чужой сайт не может добавить этот заголовок без разрешения CORS, а мы его не даём. */
export const requireOwnClient: MiddlewareHandler<AdminEnv> = async (c, next) => {
  if (c.req.method !== "GET" && c.req.header("x-easyqueue-admin") !== "1") {
    return c.json({ error: "Запрос отклонён" }, 403);
  }
  await next();
};
