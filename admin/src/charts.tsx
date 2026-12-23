import type { LucideIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useCallback, useState } from "react";
import { num, shortDay } from "./format.ts";
import { CardHead } from "./ui.tsx";
import { tr } from "./i18n.ts";

export interface Series<K extends string> {
  key: K;
  name: string;
  /** номер цвета палитры; закреплён за показателем, а не за местом в списке */
  slot: 1 | 2;
}

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 4, 5, 8, 10].map((m) => m * power).find((m) => m >= value && m % 4 === 0) ?? Math.ceil(value / (4 * power)) * 4 * power;
}

const HEIGHT = 220;
const PAD = { top: 12, right: 4, bottom: 24, left: 36 };

/** Столбец с закруглённым верхом и прямым основанием. */
function columnPath(x: number, y: number, w: number, h: number, round: boolean): string {
  const r = round ? Math.min(4, w / 2, h) : 0;
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export function ColumnChart<K extends string>(props: { title: string; data: ({ day: string } & Record<K, number>)[]; series: Series<K>[]; empty: string }) {
  const { data, series } = props;
  const [width, setWidth] = useState(600);
  const [active, setActive] = useState<number | null>(null);
  // Функция вместо useRef: у пустого графика этого элемента нет, а появиться он может позже.
  const measure = useCallback((element: HTMLDivElement) => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const total = (d: Record<K, number>) => series.reduce((n, s) => n + d[s.key], 0);
  const isEmpty = data.every((d) => total(d) === 0);
  const max = niceMax(Math.max(...data.map(total)));
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const band = plotW / data.length;
  const barW = Math.max(1, Math.min(24, band - 2));
  const y = (v: number) => PAD.top + plotH * (1 - v / max);
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(plotW / 64))));
  const shown = active === null ? null : data[active]!;

  return (
    <ChartCard
      title={props.title}
      legend={series.length > 1 && !isEmpty && series.map((s) => <span key={s.key}><i className={`swatch s${s.slot}`} />{s.name}</span>)}
      table={
        <table>
          <thead><tr><th>{tr("День")}</th>{series.map((s) => <th key={s.key} className="num">{s.name}</th>)}</tr></thead>
          <tbody>{data.filter((d) => total(d) > 0).map((d) => <tr key={d.day}><td>{shortDay(d.day)}</td>{series.map((s) => <td key={s.key} className="num">{num(d[s.key])}</td>)}</tr>)}</tbody>
        </table>
      }
      empty={isEmpty ? props.empty : undefined}
    >
      <div className="plot" ref={measure} onPointerLeave={() => setActive(null)}>
        <svg width={width} height={HEIGHT} role="group" aria-label={props.title}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(max * f)} y2={y(max * f)} className={f === 0 ? "baseline" : "grid"} />
              <text x={PAD.left - 8} y={y(max * f) + 4} textAnchor="end">{num(max * f)}</text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = PAD.left + band * i + (band - barW) / 2;
            const parts = series.filter((s) => d[s.key] > 0);
            let base = 0;
            return (
              <g
                key={d.day} tabIndex={total(d) > 0 ? 0 : -1} role="img" className={active === i ? "lifted" : undefined}
                aria-label={`${shortDay(d.day)}: ${series.map((s) => `${s.name} ${num(d[s.key])}`).join(", ")}`}
                onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
              >
                <rect x={PAD.left + band * i} y={PAD.top} width={band} height={plotH} fill="transparent" />
                {parts.map((s, j) => {
                  const bottom = y(base) - (j > 0 ? 2 : 0);
                  base += d[s.key];
                  return <path key={s.key} className={`fill s${s.slot}`} style={{ "--i": i, "--base": `${y(0)}px` } as CSSProperties} d={columnPath(x, y(base), barW, Math.max(1, bottom - y(base)), j === parts.length - 1)} />;
                })}
                {(data.length - 1 - i) % labelEvery === 0 && (
                  <text x={Math.min(x + barW / 2, width - 24)} y={HEIGHT - 6} textAnchor="middle">{shortDay(d.day)}</text>
                )}
              </g>
            );
          })}
        </svg>
        {shown && active !== null && (
          <div className="tooltip" style={{ left: Math.min(Math.max(PAD.left + band * (active + 0.5), 84), width - 84) }}>
            <span className="muted">{shortDay(shown.day)}</span>
            {series.map((s) => <span key={s.key}><i className={`key s${s.slot}`} /><b>{num(shown[s.key])}</b> {s.name}</span>)}
          </div>
        )}
      </div>
    </ChartCard>
  );
}

export function BarList(props: { title: string; data: { name: string; n: number }[]; empty: string; unit: string }) {
  const max = Math.max(1, ...props.data.map((d) => d.n));
  // Все значения подписаны, поэтому отдельная таблица и всплывающая подсказка не нужны.
  return (
    <ChartCard title={props.title} empty={props.data.length === 0 ? props.empty : undefined}>
      <ul className="bars" aria-label={`${props.title}, ${props.unit}`}>
        {props.data.map((d, i) => (
          <li key={d.name}>
            <span>{d.name}</span><b>{num(d.n)}</b>
            <span className="rail"><i className="bar s1" style={{ width: `${(d.n / max) * 100}%`, "--i": i } as CSSProperties} /></span>
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

function ChartCard(props: { title: string; legend?: ReactNode; table?: ReactNode; empty?: string; children: ReactNode }) {
  return (
    <section className="card">
      <CardHead title={props.title}>{!props.empty && props.legend && <div className="legend">{props.legend}</div>}</CardHead>
      {props.empty ? <p className="muted">{props.empty}</p> : (
        <>
          {props.children}
          {props.table && <details><summary>{tr("Таблица")}</summary><div className="table-wrap">{props.table}</div></details>}
        </>
      )}
    </section>
  );
}

/** Линия без осей: только форма изменения. Точные числа есть на графике рядом. */
function Spark({ data }: { data: number[] }) {
  const max = Math.max(1, ...data);
  const line = data.map((v, i) => `${i === 0 ? "M" : "L"}${(i / Math.max(1, data.length - 1)) * 100},${38 - (v / max) * 32}`).join("");
  return <svg className="spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden><path d={`${line}V40H0Z`} /><path d={line} /></svg>;
}

export function Tile(props: { icon: LucideIcon; label: string; value: ReactNode; note?: ReactNode; trend?: number[] }) {
  return (
    <div className="card tile">
      <span className="tile-label"><props.icon size={18} />{props.label}</span>
      <strong>{props.value}</strong>
      {props.note && <small>{props.note}</small>}
      {props.trend && props.trend.some(Boolean) && <Spark data={props.trend} />}
    </div>
  );
}
