export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  LLM_PROVIDER: string;
  LLM_BASE_URL: string;
  LLM_MODEL: string;
  LLM_EXTRA_BODY: string;
  /** модель для приветствий; пусто: та же, что для диалога */
  LLM_WRITER_MODEL?: string;
  LLM_TIMEOUT_MS: string;
  LLM_DAILY_LIMIT_PER_CLIENT: string;
  LLM_DAILY_LIMIT_PER_BUSINESS: string;
  TELEGRAM_API_BASE: string;
  /** публичный адрес; пусто: взять из запроса */
  PUBLIC_URL?: string;
  /** секрет, не короче 32 символов: шифрует токены ботов и API-ключи в базе */
  ENCRYPTION_KEY?: string;
  /** секрет, не короче 24 символов: первый вход в админку */
  ADMIN_KEY?: string;
}
