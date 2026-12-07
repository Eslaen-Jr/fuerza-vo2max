// Cálculo de cargas y construcción del plan de un día.
import { calcLoad, fmtKg, fmtNum, roundTo } from './math';
import { currentBbbPct, daySlots, getWeek, isDeloadWeek, weekKey } from './method';
import { parseSet, parseSlot, toCluster, type ParsedSet, type Slot } from './parse';
import {
  LIFT_NAMES, LOWER,
  type CardioConfig, type DayKey, type Exercise, type LiftId, type LiftState, type Method, type ProgramInstance, type SetKind,
} from './types';

export interface SetLoadInput {
  tm: number;
  f?: number;
  step?: number;
  /** Peso logrado en la serie al RM del día (para of1st y same). */
  rmWeight?: number;
}

/** Carga de una serie según su base. Lanza un error claro si falta el peso de la primera serie. */
export function calcSetLoad(p: ParsedSet, i: SetLoadInput): number {
  const step = i.step ?? 2.5;
  if (p.base === 'tm') return calcLoad(i.tm, p.pct, i.f ?? 1, step);
  if (i.rmWeight == null || Number.isNaN(i.rmWeight)) {
    throw new Error(
      p.base === 'first'
        ? 'Falta el peso de la primera serie del día (serie al RM): regístrala antes de calcular esta carga.'
        : 'Falta el peso de la serie al RM: regístrala antes de repetir el mismo peso.',
    );
  }
  return roundTo(i.rmWeight * p.pct, step);
}

export interface PlannedSet {
  index: number;
  kind: SetKind;
  reps: number;
  repsMax?: number;
  amrap: boolean;
  rir?: number;
  pct?: number;
  base: ParsedSet['base'];
  rm: boolean;
  kg: number | null;
  refTm?: number;
  factor?: number;
  formula: string;
  clusters: number[] | null;
  intraRestSec?: number;
  error?: string;
  suggestedKg?: number;
}

export interface PlannedSlot {
  slotKey: string;
  raw: string;
  slot: Slot;
  exerciseId?: string;
  name: string;
  role?: Exercise['role'];
  lift?: LiftId;
  sets: PlannedSet[];
  cardio?: 'vo2_4x4' | 'zone2';
  gap?: boolean;
  clusterEligible: boolean;
  clusterOn: boolean;
  notes: string[];
  free: boolean;
}

export interface PlanContext {
  method: Method;
  program: Pick<ProgramInstance, 'cycle' | 'clusterSlots' | 'subs' | 'loadAdjust' | 'bbbIndex' | 'bbbPct' | 'weekOverrides'>;
  cycle: number;
  week: number;
  day: DayKey;
  lifts: Record<LiftId, LiftState>;
  exercises: Record<string, Exercise>;
  roundingKg: number;
  cardio?: CardioConfig;
  tight?: 'load' | 'sets';
  /** Peso de la serie al RM registrada hoy, por slot. */
  rmWeights?: Record<string, number>;
  /** Último peso usado por ejercicio. */
  lastLoads?: Record<string, number>;
}

const adjKey = (lift: string, pct: number) => `${lift}@${pct}`;

export function resolveExerciseId(ctx: Pick<PlanContext, 'program' | 'cycle' | 'week' | 'day'>, slotKey: string, id: string): string {
  const today = ctx.program.subs?.[`${ctx.cycle}-${ctx.week}-${ctx.day}`]?.[slotKey];
  const cyc = ctx.program.subs?.[`c${ctx.cycle}`]?.[slotKey];
  return today ?? cyc ?? id;
}

const TEST_WARMUP = ['1x5@0.50', '1x3@0.70', '1x2@0.80', '1x1@0.90'];

function expand(list: string[]): ParsedSet[] {
  return list.map((s) => parseSet(s));
}

/** Construye el plan completo de un día. */
export function buildDayPlan(ctx: PlanContext): PlannedSlot[] {
  const { method, cycle, week, day } = ctx;
  const ov = ctx.program.weekOverrides?.[weekKey(cycle, week)];
  const w = getWeek(method, cycle, week);
  const deload = isDeloadWeek(method, cycle, week, ov);
  const out: PlannedSlot[] = [];
  for (const ref of daySlots(method, day, ov)) {
    try {
      const ps = planSlot(ctx, ref.slot, ref.slotKey, w, deload);
      if (ps) out.push(ps);
    } catch (e) {
      out.push({
        slotKey: ref.slotKey, raw: ref.slot, slot: { type: 'cardio', kind: 'zone2' }, name: ref.slot, sets: [],
        clusterEligible: false, clusterOn: false, notes: [(e as Error).message], free: true, gap: true,
      });
    }
  }
  return out;
}

function planSlot(ctx: PlanContext, raw: string, slotKey: string, w: ReturnType<typeof getWeek>, deload: boolean): PlannedSlot | null {
  const { method, exercises, lifts } = ctx;
  const step = ctx.roundingKg;
  let slot = parseSlot(raw);
  const clusterOn = !!ctx.program.clusterSlots?.[slotKey];
  const notes: string[] = [];
  const isTest = !!w?.test;

  if (slot.type === 'cardio') {
    let kind = slot.kind;
    const rule = ctx.cardio?.deloadRule;
    if (deload && kind === 'vo2_4x4' && rule?.enabled && rule.day === ctx.day) {
      kind = 'zone2';
      notes.push('Semana de descarga: el 4×4 se cambia por zona 2.');
    }
    return {
      slotKey, raw, slot: { type: 'cardio', kind }, name: kind === 'vo2_4x4' ? 'Intervalos 4×4' : 'Zona 2',
      sets: [], cardio: kind, clusterEligible: false, clusterOn: false, notes, free: true,
    };
  }

  if (slot.type === 'main') {
    const lift = slot.lift;
    const L = lifts[lift];
    const ex = exercises[lift];
    const exStep = ex?.roundingKg ?? step;
    const list = isTest
      ? [...TEST_WARMUP, '1x1@1.05']
      : w?.main?.[lift] ?? w?.main?.all ?? [];
    const parsed = expand(list);
    const isPB = method.rules.includes('pb_top_rir');
    const sets: PlannedSet[] = [];
    let idx = 0;
    parsed.forEach((p0, gi) => {
      const p = clusterOn ? toCluster(p0, { isTest }) : p0;
      for (let k = 0; k < p.count; k++) {
        let kind: SetKind = isPB && gi > 0 ? 'backoff' : 'main';
        if (isTest && gi === parsed.length - 1) kind = 'test';
        const useRm = p.rm || method.dropBase === 'rm';
        const baseVal = useRm ? L.rmKg : L.tmKg;
        const baseName = useRm ? 'RM' : 'TM';
        let kg: number | null = null;
        let formula = '';
        let error: string | undefined;
        try {
          if (p.base === 'tm') {
            kg = calcLoad(baseVal, p.pct, 1, exStep);
            formula = `${baseName} ${fmtKg(baseVal)} × ${fmtNum(p.pct, 3)} = ${fmtKg(baseVal * p.pct)} → ${fmtKg(kg)} kg`;
          } else {
            const rw = ctx.rmWeights?.[slotKey];
            kg = calcSetLoad(p, { tm: baseVal, step: exStep, rmWeight: rw });
            formula = p.base === 'same'
              ? `Mismo peso que la serie al RM: ${fmtKg(kg)} kg`
              : `Primera serie ${fmtKg(rw)} × ${fmtNum(p.pct, 3)} = ${fmtKg(rw! * p.pct)} → ${fmtKg(kg)} kg`;
          }
          const adj = ctx.program.loadAdjust?.[adjKey(lift, p.pct)];
          if (adj && kg != null) {
            kg += adj;
            formula += ` + ajuste ${fmtKg(adj)} kg = ${fmtKg(kg)} kg`;
          }
          if (ctx.tight === 'load' && kg != null) {
            const k2 = roundTo(kg * 0.95, exStep);
            formula += ` · "hoy voy justo" −5 % → ${fmtKg(k2)} kg`;
            kg = k2;
          }
          if (p.rm) formula = `Estimación inicial de la serie al ${p.reps}RM: ${formula}`;
          if (kind === 'test') formula = `Single máximo (objetivo de referencia ≈ RM): ${formula}`;
        } catch (e) {
          error = (e as Error).message;
          formula = error;
        }
        sets.push({
          index: idx++, kind, reps: p.reps, amrap: p.amrap, rir: p.rir, pct: p.pct, base: p.base, rm: p.rm,
          kg, refTm: baseVal, factor: 1, formula, clusters: p.clusters, intraRestSec: p.intraRestSec, error,
        });
      }
    });
    applyTightSets(ctx, sets);
    if (isTest) notes.push('Semana de test: sube por las aproximaciones y registra tu mejor single con su RIR.');
    return {
      slotKey, raw, slot, exerciseId: lift, name: ex?.name ?? LIFT_NAMES[lift], role: 'P', lift, sets,
      clusterEligible: true, clusterOn, notes, free: false,
    };
  }

  // Ejercicios con id (tier, supp, acc)
  const exId = resolveExerciseId(ctx, slotKey, slot.exerciseId);
  if (exId !== slot.exerciseId) {
    notes.push(`Sustituido hoy o este ciclo (original: ${exercises[slot.exerciseId]?.name ?? slot.exerciseId}).`);
    slot = { ...slot, exerciseId: exId } as Slot;
  }
  const ex = exercises[exId];
  if (!ex) throw new Error(`El ejercicio "${exId}" no existe en la biblioteca.`);
  const exStep = ex.roundingKg ?? step;
  if (ex.fatigueNote) notes.push(ex.fatigueNote);
  if (!ex.free && ex.nextLoadKg != null && ex.rotatedAtCycle === ctx.cycle) {
    notes.push(`Vuelves a este ejercicio tras una rotación: empieza cerca del 90 % de tu último registro (${fmtKg(ex.nextLoadKg)} kg).`);
  }

  if (slot.type === 'tier') {
    if (isTest) return null; // la semana de test solo hace los principales y accesorios ligeros
    const list = w?.tiers?.[slot.key] ?? method.tiers?.[slot.key];
    if (!list || !list.length) {
      const gap = w?.gaps?.includes(slot.key);
      return {
        slotKey, raw, slot, exerciseId: ex.id, name: ex.name, role: ex.role, sets: [], gap: true,
        clusterEligible: false, clusterOn: false, free: ex.free,
        notes: [gap ? 'La fuente no publica este nivel esta semana: añade las series tú.' : 'Sin series esta semana.'],
      };
    }
    const kind: SetKind = slot.key.startsWith('t3') ? 'acc' : 't2';
    const sets: PlannedSet[] = [];
    let idx = 0;
    const lift = ex.ref;
    const L = lift ? lifts[lift] : undefined;
    for (const p0 of expand(list)) {
      const p = clusterOn ? toCluster(p0) : p0;
      for (let k = 0; k < p.count; k++) {
        let kg: number | null = null;
        let formula = '';
        let error: string | undefined;
        const f = ex.factor ?? 1;
        const slf = ex.startLoadFactor ?? 1;
        try {
          if (p.base !== 'tm') {
            const rw = ctx.rmWeights?.[slotKey];
            kg = calcSetLoad(p, { tm: 0, step: exStep, rmWeight: rw });
            formula = p.base === 'same' ? `Mismo peso que la serie al RM: ${fmtKg(kg)} kg` : `Primera serie ${fmtKg(rw)} × ${fmtNum(p.pct, 3)} → ${fmtKg(kg)} kg`;
          } else if (ex.free || !L) {
            kg = null;
            formula = p.rm ? `Serie al ${p.reps}RM: peso a criterio` : 'Peso a criterio';
          } else {
            const useRm = p.rm || method.dropBase === 'rm';
            const baseVal = useRm ? L.rmKg : L.tmKg;
            const raw = baseVal * f * p.pct * slf;
            kg = roundTo(raw, exStep);
            formula = `${useRm ? 'RM' : 'TM'} ${LIFT_NAMES[lift!].toLowerCase()} ${fmtKg(baseVal)} × f ${fmtNum(f, 3)} × ${fmtNum(p.pct, 3)}${slf !== 1 ? ` × arranque ${fmtNum(slf, 2)}` : ''} = ${fmtKg(raw)} → ${fmtKg(kg)} kg`;
            if (p.rm) formula = `Estimación inicial de la serie al ${p.reps}RM: ${formula}`;
          }
          if (ctx.tight === 'load' && kg != null) {
            const k2 = roundTo(kg * 0.95, exStep);
            formula += ` · −5 % → ${fmtKg(k2)} kg`;
            kg = k2;
          }
        } catch (e) {
          error = (e as Error).message;
          formula = error;
        }
        sets.push({
          index: idx++, kind, reps: p.reps, amrap: p.amrap, rir: p.rir, pct: p.pct, base: p.base, rm: p.rm, kg,
          refTm: L?.tmKg, factor: f, formula, clusters: p.clusters, intraRestSec: p.intraRestSec, error,
          suggestedKg: kg == null ? ex.nextLoadKg ?? ctx.lastLoads?.[ex.id] : undefined,
        });
      }
    }
    applyTightSets(ctx, sets);
    return {
      slotKey, raw, slot, exerciseId: ex.id, name: ex.name, role: ex.role, lift, sets,
      clusterEligible: true, clusterOn, notes, free: ex.free || !L,
    };
  }

  if (slot.type === 'supp') {
    if (w?.noSupp || isTest) return null;
    const bbb = method.bbb;
    let lift = slot.lift;
    if (bbb?.bbbPairing === 'cross') {
      const cross: Record<LiftId, LiftId> = { press: 'bench', bench: 'press', deadlift: 'squat', squat: 'deadlift' };
      lift = cross[lift];
    }
    const pct = currentBbbPct(method, { cycle: ctx.cycle, bbbIndex: ctx.program.bbbIndex, bbbPct: ctx.program.bbbPct }) ?? 0.5;
    let nSets = slot.sets;
    let reps = slot.reps;
    if (deload && bbb?.deload) {
      const m = /^(\d+)x(\d+)$/.exec(bbb.deload);
      if (m) { nSets = Number(m[1]); reps = Number(m[2]); }
    }
    const L = lifts[lift];
    const base: ParsedSet = { count: nSets, reps, amrap: false, pct, base: 'tm', rm: false, clusters: null };
    const p = clusterOn ? toCluster(base) : base;
    let kg = calcLoad(L.tmKg, pct, 1, exStep);
    let formula = `TM ${LIFT_NAMES[lift].toLowerCase()} ${fmtKg(L.tmKg)} × BBB ${fmtNum(pct, 2)} = ${fmtKg(L.tmKg * pct)} → ${fmtKg(kg)} kg (sin f)`;
    if (ctx.tight === 'load') {
      const k2 = roundTo(kg * 0.95, exStep);
      formula += ` · −5 % → ${fmtKg(k2)} kg`;
      kg = k2;
    }
    const sets: PlannedSet[] = Array.from({ length: nSets }, (_, i) => ({
      index: i, kind: 'supp' as SetKind, reps, amrap: false, pct, base: 'tm' as const, rm: false, kg, refTm: L.tmKg, factor: 1,
      formula, clusters: p.clusters, intraRestSec: p.intraRestSec,
    }));
    applyTightSets(ctx, sets);
    if (!clusterOn && LOWER.includes(lift) && method.id.startsWith('five31') && method.variant !== 'original') {
      notes.push('Sugerencia: el BBB de tren inferior admite cluster sets (mismas repeticiones y carga, con descansos cortos).');
    }
    return {
      slotKey, raw, slot, exerciseId: ex.id, name: ex.name, role: ex.role, lift, sets,
      clusterEligible: true, clusterOn, notes, free: false,
    };
  }

  // acc
  const s = slot as Extract<Slot, { type: 'acc' }>;
  let nSets = s.sets ?? ex.defaults?.sets ?? 3;
  const repsMin = s.repsMin ?? ex.defaults?.reps[0] ?? 10;
  const repsMax = s.repsMax ?? ex.defaults?.reps[1] ?? repsMin;
  const rir = s.rir ?? ex.defaults?.rir;
  if (w?.halveAccessories || isTest) nSets = Math.max(1, Math.ceil(nSets / 2));
  const suggested = ex.nextLoadKg ?? ctx.lastLoads?.[ex.id];
  const sets: PlannedSet[] = Array.from({ length: nSets }, (_, i) => ({
    index: i, kind: 'acc' as SetKind, reps: repsMin, repsMax, amrap: false, rir, base: 'tm' as const, rm: false, kg: null,
    formula: suggested != null ? `Peso a criterio · sugerido ${fmtKg(suggested)} kg (${ex.nextLoadKg != null ? 'progresión' : 'último usado'})` : 'Peso a criterio',
    clusters: null, suggestedKg: suggested,
  }));
  applyTightSets(ctx, sets);
  if (w?.halveAccessories) notes.push('Descarga: accesorios a la mitad de series.');
  return {
    slotKey, raw, slot, exerciseId: ex.id, name: ex.name, role: ex.role, sets,
    clusterEligible: false, clusterOn: false, notes, free: true,
  };
}

function applyTightSets(ctx: PlanContext, sets: PlannedSet[]) {
  if (ctx.tight !== 'sets' || sets.length <= 1) return;
  // Quita una serie no AMRAP (la última que no sea AMRAP ni test).
  for (let i = sets.length - 1; i >= 0; i--) {
    if (!sets[i].amrap && sets[i].kind !== 'test' && !sets[i].rm) {
      sets.splice(i, 1);
      break;
    }
  }
  sets.forEach((s, i) => (s.index = i));
}

/** Pesos de la serie al RM registrados hoy, por slot (primer set con rmSet). */
export function rmWeightsFromSets(sets: { slotKey?: string; rmSet?: boolean; actualKg: number }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of sets) if (s.rmSet && s.slotKey && out[s.slotKey] == null) out[s.slotKey] = s.actualKg;
  return out;
}
