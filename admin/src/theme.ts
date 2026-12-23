import { flushSync } from "react-dom";

const KEY = "eq-theme";
export type Theme = "light" | "dark";
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function currentTheme(): Theme {
  const saved = document.documentElement.dataset.theme;
  return saved === "light" || saved === "dark" ? saved : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function restoreTheme(): void {
  const saved = localStorage.getItem(KEY);
  if (saved) document.documentElement.dataset.theme = saved;
}

/** Новая тема раскрывается кругом от кнопки. */
export async function toggleTheme(from: { x: number; y: number }, onChange: (t: Theme) => void): Promise<void> {
  const next = currentTheme() === "dark" ? "light" : "dark";
  const root = document.documentElement;
  const apply = () => {
    root.dataset.theme = next;
    localStorage.setItem(KEY, next);
    flushSync(() => onChange(next));
  };
  if (!document.startViewTransition || calm()) return apply();
  root.classList.add("theme-reveal");
  const transition = document.startViewTransition(apply);
  await transition.ready;
  const radius = Math.hypot(Math.max(from.x, innerWidth - from.x), Math.max(from.y, innerHeight - from.y));
  root.animate(
    { clipPath: [`circle(0 at ${from.x}px ${from.y}px)`, `circle(${radius}px at ${from.x}px ${from.y}px)`] },
    { duration: 550, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", pseudoElement: "::view-transition-new(root)" },
  );
  await transition.finished;
  root.classList.remove("theme-reveal");
}

/** Смена экрана: подсветка меню плавно переезжает к новому пункту. */
export function withTransition(update: () => void): void {
  if (!document.startViewTransition || calm() || document.hidden) return update();
  const transition = document.startViewTransition(() => flushSync(update));
  // При быстрых переходах браузер отменяет прежнюю анимацию. Экран к этому времени уже обновлён.
  transition.ready.catch(() => undefined);
  transition.finished.catch(() => undefined);
}
