import type { Env } from "./env.ts";

export const PLATFORM = "platform";
export type SecretName = "llm_api_key" | "bot_token" | "webhook_secret";

const MIN_KEY = 32;
const encoder = new TextEncoder();
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const canStoreSecrets = (env: Env) => (env.ENCRYPTION_KEY?.length ?? 0) >= MIN_KEY;

async function encryptionKey(env: Env): Promise<CryptoKey> {
  if (!canStoreSecrets(env)) throw new Error("ENCRYPTION_KEY is missing or shorter than 32 characters");
  const material = await crypto.subtle.digest("SHA-256", encoder.encode(env.ENCRYPTION_KEY));
  return crypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Владелец и название входят в подпись: шифротекст нельзя переставить другой организации. */
const context = (scope: string, name: SecretName) => encoder.encode(`${scope}\n${name}`);

export async function secretStatement(env: Env, scope: string, name: SecretName, value: string, now: number) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: context(scope, name) },
    await encryptionKey(env),
    encoder.encode(value),
  );
  return env.DB.prepare(
    `INSERT INTO secrets (scope, name, ciphertext, hint, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (scope, name) DO UPDATE SET ciphertext = excluded.ciphertext, hint = excluded.hint, updated_at = excluded.updated_at`,
  ).bind(scope, name, `${toBase64(iv)}.${toBase64(new Uint8Array(data))}`, value.slice(-4), now);
}

export async function deleteSecret(env: Env, scope: string, name: SecretName): Promise<void> {
  await env.DB.prepare("DELETE FROM secrets WHERE scope = ? AND name = ?").bind(scope, name).run();
}

export async function readSecret(env: Env, scope: string, name: SecretName): Promise<string | null> {
  const row = await env.DB.prepare("SELECT ciphertext FROM secrets WHERE scope = ? AND name = ?")
    .bind(scope, name)
    .first<{ ciphertext: string }>();
  if (!row) return null;
  const [iv, data] = row.ciphertext.split(".") as [string, string];
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv), additionalData: context(scope, name) },
    await encryptionKey(env),
    fromBase64(data),
  );
  return new TextDecoder().decode(plain);
}

/** Последние символы ключа для показа в админке; null, если ключ не задан. */
export async function secretHint(env: Env, scope: string, name: SecretName): Promise<string | null> {
  const row = await env.DB.prepare("SELECT hint FROM secrets WHERE scope = ? AND name = ?")
    .bind(scope, name)
    .first<{ hint: string }>();
  return row?.hint ?? null;
}
