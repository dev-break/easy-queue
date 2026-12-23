export interface Interval {
  start: number;
  end: number;
}

export interface Slot {
  start: number;
  staffId: number;
}

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && a.end > b.start;
}

/** Начала свободных интервалов внутри рабочего времени одного сотрудника. */
export function freeStarts(
  work: Interval[],
  busy: Interval[],
  durationSec: number,
  stepSec: number,
  notBefore: number,
): number[] {
  const result: number[] = [];
  for (const w of work) {
    for (let start = w.start; start + durationSec <= w.end; start += stepSec) {
      const candidate = { start, end: start + durationSec };
      if (start >= notBefore && !busy.some((b) => overlaps(candidate, b))) result.push(start);
    }
  }
  return result;
}
