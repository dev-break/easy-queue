/** «Қошқар мүйіз», бараний рог: главный мотив казахского орнамента. Рисуется линиями, поэтому его можно «прочертить». */
const HORNS = [
  "M50 50V34C50 12 86 10 86 33C86 49 66 49 67 36",
  "M50 50V34C50 12 14 10 14 33C14 49 34 49 33 36",
  "M50 50V66C50 88 86 90 86 67C86 51 66 51 67 64",
  "M50 50V66C50 88 14 90 14 67C14 51 34 51 33 64",
];

export function Motif({ className = "motif" }: { className?: string }) {
  return (
    <svg className={`${className} draw`} viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" aria-hidden>
      {HORNS.map((d) => <path key={d} d={d} pathLength={1} />)}
    </svg>
  );
}

/** Узор на всю площадь. columns задаёт размер одного мотива относительно ширины, accent: номер золотого мотива. */
export function Ornament({ columns, rows, animated = false, accent }: { columns: number; rows: number; animated?: boolean; accent?: number }) {
  return (
    <svg className={`ornament${animated ? " draw" : ""}`} viewBox={`0 0 ${columns * 100} ${rows * 100}`} preserveAspectRatio="xMidYMid slice" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" aria-hidden>
      {Array.from({ length: columns * rows }, (_, i) => {
        const x = i % columns, y = Math.floor(i / columns);
        return (
          <g key={i} transform={`translate(${x * 100} ${y * 100})`} stroke={i === accent ? "#f2b33d" : undefined}>
            {x > 0 && y > 0 && <path d="M0-9 9 0 0 9-9 0Z" fill="currentColor" stroke="none" />}
            {HORNS.map((d) => <path key={d} d={d} pathLength={1} style={animated ? { animationDelay: `${(x + y) * 110}ms` } : undefined} />)}
          </g>
        );
      })}
    </svg>
  );
}

/** Знак продукта: один мотив в золотом квадрате. */
export function Mark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <rect width="100" height="100" rx="28" fill="#f2b33d" />
      <g transform="translate(14 14) scale(0.72)" fill="none" stroke="#06232a" strokeWidth="9" strokeLinecap="round">
        {HORNS.map((d) => <path key={d} d={d} />)}
      </g>
    </svg>
  );
}
