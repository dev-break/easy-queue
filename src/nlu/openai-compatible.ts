import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { SYSTEM_PROMPT, userPrompt } from "./prompt.ts";
import { type LanguageModel, ModelError, ModelOutput, type NluRequest, type NluResult } from "./types.ts";

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  /** поля, которые понимает конкретный сервис, например provider и reasoning у OpenRouter */
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
}

const RESPONSE_FORMAT = zodResponseFormat(ModelOutput, "client_message");
const ATTEMPTS = 2;

/** Любой сервис с методом POST /chat/completions и ответом по JSON-схеме: OpenRouter, OpenAI, vLLM. */
export class OpenAiCompatibleModel implements LanguageModel {
  readonly #client: OpenAI;
  readonly #o: OpenAiCompatibleOptions;
  constructor(options: OpenAiCompatibleOptions) {
    this.#o = options;
    this.#client = new OpenAI({
      apiKey: options.apiKey,
      baseURL: options.baseUrl,
      // SDK ждёт между повторами до минуты. Клиент в чате столько ждать не будет, поэтому повторяем сами.
      maxRetries: 0,
      ...(options.fetch && { fetch: options.fetch }),
    });
  }

  async understand(request: NluRequest): Promise<NluResult> {
    // Общий срок на все попытки.
    const signal = AbortSignal.timeout(this.#o.timeoutMs);
    let last: ModelError | undefined;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      try {
        return await this.#call(request, signal);
      } catch (error) {
        last = toModelError(error, signal.aborted);
        if (signal.aborted || !isRetryable(last)) break;
      }
    }
    throw last;
  }

  async #call(request: NluRequest, signal: AbortSignal): Promise<NluResult> {
    const completion = await this.#client.chat.completions.create(
      {
        ...this.#o.extraBody,
        model: this.#o.model,
        max_tokens: 2000,
        stream: false,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt(request) },
        ],
        response_format: RESPONSE_FORMAT,
      },
      { signal },
    );
    // Сервисы, совместимые с OpenAI, соблюдают формат ответа не полностью: OpenRouter, например,
    // может вернуть 200 с полем error и без choices.
    const choice = completion.choices?.[0];
    if (!choice) throw new ModelError("bad_output", "no_choices");
    if (choice.finish_reason && choice.finish_reason !== "stop") {
      throw new ModelError("bad_output", `finish_${choice.finish_reason}`);
    }
    return {
      output: parseOutput(choice.message?.content ?? ""),
      inputTokens: completion.usage?.prompt_tokens ?? 0,
      outputTokens: completion.usage?.completion_tokens ?? 0,
      // Поля cost нет в OpenAI, его добавляет OpenRouter.
      costMicro: Math.round(((completion.usage as { cost?: number } | undefined)?.cost ?? 0) * 1e6),
    };
  }
}

function parseOutput(content: string): ModelOutput {
  // Некоторые модели оборачивают JSON в ```json, даже когда задана схема.
  const json = content.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new ModelError("bad_output", "invalid_json");
  }
  const parsed = ModelOutput.safeParse(value);
  if (!parsed.success) throw new ModelError("bad_output", "schema_mismatch");
  return parsed.data;
}

/** В текст ошибки попадает только код: ответ сервиса может содержать сообщение клиента. */
function toModelError(error: unknown, timedOut: boolean): ModelError {
  if (error instanceof ModelError) return error;
  if (timedOut) return new ModelError("outage", "timeout");
  if (error instanceof OpenAI.APIError && error.status) return new ModelError("outage", `http_${error.status}`);
  return new ModelError("outage", (error as Error).name);
}

function isRetryable(error: ModelError): boolean {
  if (error.kind === "bad_output") return true;
  const status = /^http_(\d+)$/.exec(error.message)?.[1];
  return !status || status === "408" || status === "429" || Number(status) >= 500;
}
