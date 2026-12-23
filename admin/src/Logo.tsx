import { useId } from "react";

/** Буква Q, она же пузырь чата, с галочкой «записано» внутри. Тот же рисунок лежит в favicon.svg. */
const BUBBLE = "M45.5 45.5A19 19 0 1 0 41 48.7L50 51Z";
const CHECK = "M23.5 32.5l6 6 11-12";

export function Mark({ size = 34 }: { size?: number }) {
  // Свой градиент у каждого знака: ссылка на градиент из скрытого элемента не работает.
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#25c4dd" /><stop offset="1" stopColor="#0a6f8c" /></linearGradient>
      </defs>
      <rect width="64" height="64" rx="17" fill={`url(#${id})`} />
      <g fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"><path d={BUBBLE} /><path d={CHECK} /></g>
    </svg>
  );
}

/** Контур логотипа для пустых экранов, прочерчивается при появлении. */
export function Outline() {
  return (
    <svg className="outline draw" viewBox="8 8 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={BUBBLE} pathLength={1} /><path d={CHECK} pathLength={1} />
    </svg>
  );
}
