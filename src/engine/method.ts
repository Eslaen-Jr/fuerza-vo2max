// Normalización y consultas sobre métodos.
import type { DayKey, Method, MethodWeek, ProgramInstance, WeekOverride } from './types';

/**
 * Convierte un JSON de método (incluido el formato del GZCL original, con t1/t2a/t2b/t3)
 * a la forma común que interpreta el motor. No modifica el objeto de entrada.
 */
export function normalizeMethod(raw: any): Method {
  const m = JSON.parse(JSON.stringify(raw));
  const tierKeys = new Set<string>(Object.keys(m.tiers ?? {}));
  m.variant = m.variant ?? 'adapted';
  m.testWeek = m.testWeek ?? { enabled: false };
  m.rules = m.rules ?? [];
  m.weeks = (m.weeks ?? []).map((w: any): MethodWeek => {
    if (w.main) {
      Object.keys(w.tiers ?? {}).forEach((k) => tierKeys.add(k));
      return w;
    }
    // Formato GZCL original: t1 es el principal; t2a, t2b y t3 son niveles.
    const out: MethodWeek = { w: w.w, main: { all: w.t1 ?? [] }, tiers: {} };
    if (w.label) out.label = w.label;
    if (w.gaps) out.gaps = w.gaps;
    for (const k of Object.keys(w)) {
      if (['w', 'label', 't1', 'gaps', 'main', 'tiers'].includes(k)) continue;
      if (!/^t\d/.test(k)) continue;
      tierKeys.add(k);
      const v = w[k];
      if (v == null) continue;
      out.tiers![k] = Array.isArray(v) ? v : [v];
    }
    if (/test/i.test(w.label ?? '')) out.test = true;
    return out;
  });
  // Slots "tier:<clave>:<ejercicio>" -> "tier:<ejercicio>:<clave>"
  m.days = (m.days ?? []).map((d: any) => ({
    day: d.day,
    slots: d.slots.map((s: string) => {
      const p = s.split(':');
      if (p[0] === 'tier' && p.length === 3 && tierKeys.has(p[1]) && !tierKeys.has(p[2])) return `tier:${p[2]}:${p[1]}`;
      return s;
    }),
  }));
  return m as Method;
}

export const hasTestWeek = (m: Method, cycle: number) =>
  !!m.testWeek?.enabled && cycle % Math.max(1, m.testWeek.everyCycles ?? 1) === 0;

/** Semanas totales del ciclo (incluida la semana de test insertada). */
export const totalWeeks = (m: Method, cycle: number) => m.cycleWeeks + (hasTestWeek(m, cycle) ? 1 : 0);

export const isInsertedTestWeek = (m: Method, cycle: number, week: number) =>
  hasTestWeek(m, cycle) && week === m.cycleWeeks + 1;

export function getWeek(m: Method, cycle: number, week: number): MethodWeek {
  if (week === 0) return { w: 0, label: 'Test inicial', main: {}, test: true };
  if (isInsertedTestWeek(m, cycle, week)) return { w: week, label: 'Semana de test', main: {}, test: true };
  return m.weeks.find((w) => w.w === week) ?? m.weeks[Math.min(week, m.weeks.length) - 1];
}

export function weekLabel(m: Method, cycle: number, week: number): string {
  const w = getWeek(m, cycle, week);
  return w?.label ?? `Semana ${week}`;
}

export const weekKey = (cycle: number, week: number) => `${cycle}-${week}`;

export function isDeloadWeek(m: Method, cycle: number, week: number, ov?: WeekOverride): boolean {
  if (ov?.deload) return true;
  const w = getWeek(m, cycle, week);
  return !!w && (/descarga/i.test(w.label ?? '') || !!w.test);
}

export function isTestWeek(m: Method, cycle: number, week: number): boolean {
  const w = getWeek(m, cycle, week);
  return !!w?.test;
}

export interface DaySlotRef { slot: string; srcDay: DayKey; index: number; slotKey: string }

/** Slots que tocan en `day`, teniendo en cuenta movimientos, saltos y repeticiones de la semana. */
export function daySlots(m: Method, day: DayKey, ov?: WeekOverride): DaySlotRef[] {
  const out: DaySlotRef[] = [];
  const skipped = new Set(ov?.skipped ?? []);
  for (const d of m.days) {
    const effective = ov?.moved?.[d.day] ?? d.day;
    if (effective !== day || skipped.has(d.day)) continue;
    d.slots.forEach((slot, index) => out.push({ slot, srcDay: d.day, index, slotKey: `${d.day}:${index}` }));
  }
  for (const r of ov?.repeated ?? []) {
    if (r.to !== day) continue;
    const d = m.days.find((x) => x.day === r.from);
    d?.slots.forEach((slot, index) => out.push({ slot, srcDay: d.day, index, slotKey: `${d.day}:${index}` }));
  }
  return out;
}

/** Días que tienen algún slot (tras movimientos). */
export function trainingDays(m: Method, ov?: WeekOverride): DayKey[] {
  const set = new Set<DayKey>();
  for (const d of m.days) {
    if (ov?.skipped?.includes(d.day)) continue;
    set.add(ov?.moved?.[d.day] ?? d.day);
  }
  for (const r of ov?.repeated ?? []) set.add(r.to);
  const order: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  return order.filter((d) => set.has(d));
}

export function currentBbbPct(m: Method, p: Pick<ProgramInstance, 'cycle' | 'bbbIndex' | 'bbbPct'>): number | undefined {
  if (!m.bbb) return undefined;
  if (p.bbbPct != null) return p.bbbPct;
  if (m.bbb.pct != null) return m.bbb.pct;
  const arr = m.bbb.pctByCycle ?? [];
  if (!arr.length) return undefined;
  const idx = Math.max(0, Math.min(arr.length - 1, p.bbbIndex ?? p.cycle - 1));
  return arr[idx];
}

export const DIFF_TEXT: Record<string, string> = {
  bbb_lower_5x10_vs_3x8: 'El original hace 5×10 del mismo levantamiento; la adaptación usa 3×8 en tren inferior y cruza los levantamientos.',
  bbb_pct_fixed_vs_ramp: 'El original fija el porcentaje del BBB (50 % por defecto); la adaptación sube 0,50 → 0,55 → 0,60 por ciclo.',
  no_cardio: 'El original no incluye 4×4 ni zona 2.',
  no_extra_accessories: 'El original solo añade un accesorio por día (tirón o core); la adaptación añade trabajo de brazos, hombro y pierna.',
  reset_after_miss_same_rule: 'Ambos reinician el TM al fallar una AMRAP: el original lo deja en el 90 %, la adaptación resta un 10 %.',
  deload_has_bbb: 'El original mantiene un BBB de 3×10 en la descarga; la adaptación lo omite.',
  cycle_12w_vs_5w: 'El original dura 12 semanas con dos tests; la adaptación usa bloques de 5 semanas.',
  rm_first_set_vs_fixed_tm: 'El original empieza cada nivel con una serie al RM y calcula el resto desde ese peso; la adaptación usa porcentajes fijos del TM.',
  one_main_lift_per_day: 'Ambos tienen un levantamiento principal por día, pero el original añade T2a y T2b además del T3.',
  tm_weekly_vs_cycle: 'El original ajusta cargas cada semana desde la serie al RM; la adaptación revisa el TM al cerrar el ciclo.',
};
