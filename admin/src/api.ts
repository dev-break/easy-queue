import { useCallback, useEffect, useRef, useState } from "react";
import { fromServer, tr } from "./i18n.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly fields: Record<string, string>;
  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { "x-easyqueue-admin": "1", ...(body !== undefined && { "content-type": "application/json" }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, tr("Нет связи с сервером"));
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== "/session") window.dispatchEvent(new Event("eq:signed-out"));
    throw new ApiError(response.status, data.error ? fromServer(data.error) : tr("Ошибка {0}", response.status), Object.fromEntries(Object.entries<string>(data.fields ?? {}).map(([k, v]) => [k, fromServer(v)])));
  }
  return data as T;
}

/** Загружает данные. Во время обновления прежние данные остаются на экране. */
export function useData<T>(path: string) {
  const [state, setState] = useState<{ path: string; data: T | null; error: string | null; loading: boolean }>({
    path, data: null, error: null, loading: true,
  });
  const current = useRef(0);
  const reload = useCallback(async () => {
    const ticket = ++current.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await api<T>(path);
      if (ticket === current.current) setState({ path, data, error: null, loading: false });
    } catch (e) {
      if (ticket === current.current) setState((s) => ({ ...s, path, error: (e as Error).message, loading: false }));
    }
  }, [path]);
  useEffect(() => void reload(), [reload]);
  return { ...state, reload };
}

export interface Me {
  label: string;
  platform: boolean;
  businesses: { id: string; name: string; timezone: string; active: boolean }[];
}

export interface Service {
  id: number;
  name_ru: string;
  name_kk: string | null;
  name_uz: string | null;
  name_en: string | null;
  duration_min: number;
  price: number;
  currency: string;
  active: boolean;
  staff_ids: number[];
  upcoming: number;
}

export interface Booking {
  id: number;
  start_at: number;
  end_at: number;
  status: "confirmed" | "cancelled";
  price: number;
  currency: string;
  service: string;
  staff: string;
  client: string | null;
  created_at: number;
  answers: { question: string; answer: string }[];
}

export interface ConnectionsInfo {
  bot: { username: string | null; token_hint: string; webhook: { ok: boolean; pending: number; last_error: string | null; last_error_at: number | null } | null } | null;
  operators: boolean;
  api_key_hint: string | null;
  own_model: string | null;
  shared_model: string;
  model_ready: boolean;
  service: string;
}

export interface Shift {
  weekday: number;
  start_min: number;
  end_min: number;
}

export interface Staff {
  id: number;
  name: string;
  active: boolean;
  service_ids: number[];
  hours: Shift[];
  time_off: { id: number; start_at: number; end_at: number }[];
  upcoming: number;
}
