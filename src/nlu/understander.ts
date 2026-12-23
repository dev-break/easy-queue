import type { TenantRepo } from "../db/tenant-repo.ts";
import type { Env } from "../env.ts";
import { logError } from "../log.ts";
import { PLATFORM } from "../secrets.ts";
import { normalize } from "./normalize.ts";
import { redact } from "./redact.ts";
import { understandByRules } from "./rules.ts";
import { createModel, downKey, effectiveModel } from "./settings.ts";
import { type LanguageModel, ModelError, type NluRequest, type Understanding } from "./types.ts";

const DOWN_SECONDS = 60;
const FAILURES_TO_OPEN = 3;
const MAX_TEXT = 1000;

// Счётчики сбоев подряд живут в памяти экземпляра воркера; сам признак недоступности общий, он в KV.
const outages = new Map<string, number>();

interface Deps {
  env: Env;
  /** подмена в тестах; null: модели нет */
  model?: LanguageModel | null;
  repo: TenantRepo;
  businessId: string;
  now: number;
}

/** Поймёт ли бот свободный текст прямо сейчас. От этого зависит, показывать ли сразу все кнопки. */
export async function assistantReady({ env, model, businessId }: Pick<Deps, "env" | "model" | "businessId">): Promise<boolean> {
  if (model !== undefined) return model !== null;
  const { settings, apiKey, ownKey } = await effectiveModel(env, businessId);
  return settings.enabled && apiKey !== null && !(await env.KV.get(downKey(ownKey ? businessId : PLATFORM)));
}

export interface Understood {
  result: Understanding;
  /** true: модель не использовалась, распознана только тема */
  degraded: boolean;
}

/** Распознаёт сообщение, а при любом сбое или превышении лимита молча переходит на ключевые слова. */
export async function understand(deps: Deps, clientId: number, request: NluRequest): Promise<Understood> {
  const result = await askModel(deps, clientId, request);
  const understood = result ? { result, degraded: false } : { result: understandByRules(request.text), degraded: true };
  await deps.repo.bumpStats(request.today, [
    understood.degraded ? "msg_fallback" : "msg_model",
    `intent:${understood.result.intent}`,
  ]);
  return understood;
}

async function askModel(deps: Deps, clientId: number, request: NluRequest): Promise<Understanding | null> {
  const { env, repo, businessId, now } = deps;
  const { settings, apiKey, ownKey } = await effectiveModel(env, businessId);
  const model = deps.model !== undefined ? deps.model : apiKey ? createModel(env, apiKey, settings) : null;
  if (!settings.enabled || !model) return null;
  const scope = ownKey ? businessId : PLATFORM;
  if (await env.KV.get(downKey(scope))) return null;

  // Лимит на организацию бережёт общий ключ; за свой ключ организация платит сама.
  const perBusiness = ownKey ? Number.MAX_SAFE_INTEGER : settings.limitPerBusiness;
  if (!(await repo.claimModelCall(clientId, request.today, settings.limitPerClient, perBusiness))) return null;

  const safe = { ...request, text: redact(request.text.slice(0, MAX_TEXT)) };
  try {
    const { output, ...usage } = await model.understand(safe);
    outages.delete(scope);
    await repo.addUsage(request.today, usage, ownKey);
    return normalize(output, request);
  } catch (error) {
    if (!(error instanceof ModelError)) throw error;
    await logError(env.DB, now, businessId, `llm_${error.kind}`, error);
    if (error.kind === "outage") {
      const failures = (outages.get(scope) ?? 0) + 1;
      outages.set(scope, failures);
      if (failures >= FAILURES_TO_OPEN) {
        outages.delete(scope);
        await env.KV.put(downKey(scope), "1", { expirationTtl: DOWN_SECONDS });
      }
    }
    return null;
  }
}
