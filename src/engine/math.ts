// Funciones base del motor (puras).

/** Redondeo al múltiplo de `step` más cercano, la mitad hacia arriba. El épsilon evita errores de coma flotante (p. ej. 28,4999999). */
export const roundTo = (x: number, step: number) => {
  if (!step || step <= 0) return x;
  const r = Math.floor(x / step + 0.5 + 1e-9) * step;
  return Math.round(r * 1000) / 1000;
};

export const computeTM = (rm: number, pct = 0.9, step = 2.5) => roundTo(rm * pct, step);

export const calcLoad = (tm: number, pct: number, f = 1, step = 2.5) => roundTo(tm * pct * f, step);

/** RM estimado (Epley). */
export const e1rm = (kg: number, reps: number) => kg * (1 + reps / 30);

/** RM estimado a partir de una serie con RIR: repeticiones posibles = reps + RIR. */
export const e1rmWithRir = (kg: number, reps: number, rir = 0) => {
  const total = reps + (rir ?? 0);
  if (total <= 1) return kg;
  return e1rm(kg, total);
};

/** FCmáx: medida si existe, si no Tanaka (208 − 0,7 × edad). */
export const hrMax = (age: number, measured?: number) => measured ?? Math.round(208 - 0.7 * age);

export const hrZone = (max: number, lo: number, hi: number): [number, number] => [Math.round(max * lo), Math.round(max * hi)];

/** VO2max por test de Cooper (12 min). */
export const cooperVo2 = (meters: number) => (meters - 504.9) / 44.73;

export const round2 = (x: number) => Math.round(x * 100) / 100;

/** Deriva de FC: (segunda mitad − primera mitad) ÷ primera mitad. */
export const hrDrift = (firstHalf: number, secondHalf: number) => (secondHalf - firstHalf) / firstHalf;

export function cooperCategory(
  vo2: number,
  c: { belowAverage: number; average: number; good: number; excellent: number },
): string {
  if (vo2 < c.belowAverage) return 'Bajo el promedio';
  if (vo2 < c.average) return 'Promedio';
  if (vo2 < c.good) return 'Bueno';
  if (vo2 < c.excellent) return 'Excelente';
  return 'Superior';
}

/** Formato de kg con coma decimal. */
export const fmtKg = (x: number | undefined | null) => {
  if (x == null || Number.isNaN(x)) return '—';
  const r = Math.round(x * 100) / 100;
  return r.toLocaleString('es-ES', { maximumFractionDigits: 2 });
};

export const fmtNum = (x: number | undefined | null, digits = 2) => {
  if (x == null || Number.isNaN(x)) return '—';
  return x.toLocaleString('es-ES', { maximumFractionDigits: digits });
};
