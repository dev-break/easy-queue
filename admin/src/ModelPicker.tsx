import { Cpu, LoaderCircle, Play } from "lucide-react";
import { useMemo, useState } from "react";
import { api, useData } from "./api.ts";
import { usd } from "./format.ts";
import { Badge, Field, useSubmit } from "./ui.tsx";

interface CatalogModel { id: string; name: string; input: number | null; output: number | null }
interface TestResult { locale: string; text: string; ok: boolean; ms: number; costMicro: number; error: string | null }

// Средний размер запроса по живым замерам: 1900 токенов на вход и 110 на выход.
const per1000 = (m: CatalogModel) => (m.input === null || m.output === null ? null : (1900 * m.input + 110 * m.output) / 1000);
const priceText = (m: CatalogModel) => { const p = per1000(m); return p === null ? "цена неизвестна" : `≈ ${usd(p)}`; };

/** Выбор модели из каталога сервиса и её быстрая проверка. */
export function ModelPicker(props: { value: string; saved: string; onChange: (id: string) => void; service: string; testPath: string; canTest: boolean; error?: string }) {
  const catalog = useData<CatalogModel[]>("/models");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ model: string; rows: TestResult[] } | null>(null);
  const test = useSubmit();
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (catalog.data ?? []).filter((m) => words.every((w) => `${m.id} ${m.name}`.toLowerCase().includes(w)));
  }, [catalog.data, query]);
  const current = catalog.data?.find((m) => m.id === props.value);

  return (
    <>
      <div className="model-now">
        <span className="avatar" style={{ "--tone": "var(--accent-soft)", "--size": "48px", color: "var(--accent)" } as React.CSSProperties}><Cpu size={24} /></span>
        <div><h3>{current?.name ?? props.value}</h3>
        <p className="muted"><code>{props.value}</code>{current && ` · ${priceText(current)} за 1000 сообщений`}</p></div>
      </div>
      <Field label="Выбрать другую" error={props.error} hint={`Модели сервиса ${props.service}, которые умеют отвечать по схеме. Справа: примерная цена 1000 сообщений.`}>
        {(id) => <input id={id} type="search" placeholder="Например, haiku или gemini" value={query} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />}
      </Field>
      {catalog.error && <p className="error-text" role="alert">{catalog.error}</p>}
      {(catalog.data || catalog.error) && (
        <div className="model-list">
          {found.map((m) => (
            <button type="button" key={m.id} aria-pressed={m.id === props.value} onClick={() => props.onChange(m.id)}>
              <span>{m.name}</span><span className="num">{priceText(m)}</span><small>{m.id}</small>
            </button>
          ))}
          {found.length === 0 && query.trim() && (
            <button type="button" onClick={() => props.onChange(query.trim())}><span>Использовать «{query.trim()}»</span></button>
          )}
        </div>
      )}
      <div className="actions">
        <button type="button" disabled={test.busy || !props.canTest} onClick={() => test.submit(async () => {
          const model = props.value;
          setResults({ model, rows: await api<TestResult[]>(props.testPath, "POST", { model }) });
        })}>{test.busy ? <LoaderCircle size={17} className="spin" /> : <Play size={17} />}Проверить модель</button>
        <span className="hint">{props.canTest ? "По одной фразе на четырёх языках. Стоит доли цента." : "Для проверки сохраните API-ключ."}</span>
      </div>
      {test.error && <p className="error-text" role="alert">{test.error}</p>}
      {results && (
        <div className="table-wrap" aria-live="polite"><table>
          <caption className="hint" style={{ textAlign: "left" }}>{results.model}</caption>
          <thead><tr><th>Фраза</th><th>Результат</th><th className="num">Время</th></tr></thead>
          <tbody>{results.rows.map((r) => (
            <tr key={r.locale}>
              <td>{r.text}</td>
              <td>{r.ok ? <Badge kind="good">верно</Badge> : <Badge kind="warn">{r.error ? "нет ответа" : "неверно"}</Badge>}{r.error && <small>{r.error}</small>}</td>
              <td className="num">{(r.ms / 1000).toFixed(1).replace(".", ",")} с</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  );
}
