// Reglas de progresión: funciones puras evaluate(context) => Recommendation[].
import { computeTM, e1rmWithRir, fmtKg, fmtNum, roundTo } from '../math';
import { isTestWeek, isInsertedTestWeek } from '../method';
import {
  LIFTS, LIFT_NAMES, LOWER,
  type Exercise, type LiftId, type LiftState, type Method, type ProgramInstance, type Recommendation, type SessionLog, type SetLog,
} from '../types';

export type RuleEvent = 'set_logged' | 'session_close' | 'week_close' | 'cycle_close';

export interface RuleContext {
  method: Method;
  program: ProgramInstance;
  lifts: Record<LiftId, LiftState>;
  exercises: Record<string, Exercise>;
  /** Sesiones del programa activo. */
  sessions: SessionLog[];
  tmPct: number;
  roundingKg: number;
  cycle: number;
  week: number;
  session?: SessionLog;
  set?: SetLog;
  /** Recomendaciones ya existentes (para no duplicar y respetar bajadas programadas). */
  existing?: Recommendation[];
}

export type NewRec = Omit<Recommendation, 'id' | 'status' | 'createdAt'>;

export interface Rule {
  id: string;
  events: RuleEvent[];
  evaluate: (ctx: RuleContext, event: RuleEvent) => NewRec[];
}

// ---------- utilidades ----------

const inc = (lift: LiftId) => (LOWER.includes(lift) ? 5 : 2.5);
const setsOf = (ctx: RuleContext, filter: (s: SessionLog) => boolean) =>
  ctx.sessions.filter(filter).flatMap((s) => s.sets.map((x) => ({ ...x, _s: s })));
const cycleSets = (ctx: RuleContext) => setsOf(ctx, (s) => s.cycle === ctx.cycle);
const weekSets = (ctx: RuleContext, week = ctx.week) => setsOf(ctx, (s) => s.cycle === ctx.cycle && s.week === week);
const base = (ctx: RuleContext, ruleId: string): Pick<NewRec, 'ruleId' | 'programId' | 'cycle' | 'week'> => ({
  ruleId, programId: ctx.program.id, cycle: ctx.cycle, week: ctx.week,
});

/** ¿Hay una bajada o retención del TM pendiente o programada para este levantamiento en el ciclo? */
function liftDropped(ctx: RuleContext, lift: LiftId): boolean {
  if (ctx.program.holdTm?.[lift]) return true;
  return (ctx.existing ?? []).some(
    (r) =>
      r.programId === ctx.program.id && r.cycle === ctx.cycle && r.target.type === 'lift' && r.target.id === lift &&
      (r.deferred || r.target.field === 'holdTm') && (r.status === 'pending' || r.status === 'scheduled' || r.status === 'applied'),
  );
}

function amrapMiss(ctx: RuleContext, ruleId: string, dropPct: number, text: (l: LiftId, s: SetLog, to: number) => string): NewRec[] {
  const out: NewRec[] = [];
  for (const lift of LIFTS) {
    const sets = weekSets(ctx).filter((s) => s.exerciseId === lift && s.amrap && (s.kind === 'main' || s.kind === 'backoff'));
    const miss = sets.find((s) => s.plannedReps != null && s.reps < s.plannedReps);
    if (!miss) continue;
    const tm = ctx.lifts[lift].tmKg;
    const to = roundTo(tm * (1 - dropPct), ctx.roundingKg);
    out.push({
      ...base(ctx, ruleId), target: { type: 'lift', id: lift, field: 'tmKg' }, from: tm, to, deferred: true,
      text: text(lift, miss, to),
    });
  }
  return out;
}

// ---------- reglas ----------

const tm_from_test: Rule = {
  id: 'tm_from_test',
  events: ['week_close'],
  evaluate(ctx) {
    if (!isInsertedTestWeek(ctx.method, ctx.cycle, ctx.week) && !isTestWeek(ctx.method, ctx.cycle, ctx.week)) return [];
    return testToRm(ctx, 'tm_from_test', weekSets(ctx).filter((s) => s.kind === 'test' || s.rmSet));
  },
};

export function testToRm(ctx: RuleContext, ruleId: string, sets: SetLog[]): NewRec[] {
  const out: NewRec[] = [];
  for (const lift of LIFTS) {
    const cand = sets.filter((s) => s.exerciseId === lift && s.actualKg > 0 && s.reps > 0);
    if (!cand.length) continue;
    const best = cand.reduce((a, b) => (e1rmWithRir(b.actualKg, b.reps, b.rir) > e1rmWithRir(a.actualKg, a.reps, a.rir) ? b : a));
    const est = e1rmWithRir(best.actualKg, best.reps, best.rir);
    const rm = roundTo(est, 0.5);
    const L = ctx.lifts[lift];
    let tm = computeTM(rm, ctx.tmPct, ctx.roundingKg);
    const hold = ctx.program.holdTm?.[lift];
    if (hold) tm = Math.min(tm, L.tmKg);
    const how = best.reps === 1 && !best.rir
      ? `single de ${fmtKg(best.actualKg)} kg`
      : `RM estimado de ${fmtKg(best.actualKg)} kg × ${best.reps}${best.rir ? ` a RIR ${best.rir}` : ''} = ${fmtKg(est)} kg`;
    out.push({
      ...base(ctx, ruleId), target: { type: 'lift', id: lift, field: 'rmKg' }, from: L.rmKg, to: rm, hold: !!hold,
      text: `${LIFT_NAMES[lift]}: ${how}. RM ${fmtKg(L.rmKg)} → ${fmtKg(rm)} kg y TM → ${fmtKg(tm)} kg (${Math.round(ctx.tmPct * 100)} %)${hold ? ', con el TM retenido' : ''}.`,
    });
  }
  return out;
}

const dup_block: Rule = {
  id: 'dup_block',
  events: ['week_close'],
  evaluate(ctx) {
    if (ctx.week !== 3) return [];
    const out: NewRec[] = [];
    for (const lift of LIFTS) {
      const sets = weekSets(ctx).filter((s) => s.exerciseId === lift && s.kind === 'main' && (s.pct ?? 0) >= 0.999);
      if (!sets.length) continue;
      const last = sets[sets.length - 1];
      const missed = sets.some((s) => s.plannedReps != null && s.reps < s.plannedReps);
      if (last.rir === 0 || missed) {
        out.push({
          ...base(ctx, 'dup_block'), target: { type: 'lift', id: lift, field: 'holdTm' }, from: false, to: true,
          text: `${LIFT_NAMES[lift]}: la última serie al 100 % ${missed ? 'perdió repeticiones' : 'quedó a RIR 0'}. El TM del ciclo siguiente no sube.`,
        });
      }
    }
    return out;
  },
};

const tm_from_amrap: Rule = {
  id: 'tm_from_amrap',
  events: ['cycle_close'],
  evaluate(ctx) {
    const out: NewRec[] = [];
    for (const lift of LIFTS) {
      if (liftDropped(ctx, lift)) continue;
      const sets = cycleSets(ctx).filter((s) => s.exerciseId === lift && s.amrap && s.actualKg > 0 && s.reps > 0 && s.kind !== 'test');
      if (!sets.length) continue;
      const best = sets.reduce((a, b) => (e1rmWithRir(b.actualKg, b.reps, b.rir) > e1rmWithRir(a.actualKg, a.reps, a.rir) ? b : a));
      const est = e1rmWithRir(best.actualKg, best.reps, best.rir);
      const cur = ctx.lifts[lift].tmKg;
      const target = roundTo(est * ctx.tmPct, ctx.roundingKg);
      const to = Math.min(Math.max(cur, target), cur + inc(lift));
      if (to === cur) continue;
      out.push({
        ...base(ctx, 'tm_from_amrap'), target: { type: 'lift', id: lift, field: 'tmKg' }, from: cur, to,
        text: `${LIFT_NAMES[lift]}: mejor AMRAP ${fmtKg(best.actualKg)} × ${best.reps} → RM estimado ${fmtKg(est)} kg; ${Math.round(ctx.tmPct * 100)} % = ${fmtKg(target)} kg, con tope de +${fmtKg(inc(lift))} kg.`,
      });
    }
    return out;
  },
};

const gzcl_drop: Rule = {
  id: 'gzcl_drop',
  events: ['week_close'],
  evaluate(ctx) {
    if (ctx.week !== 1 && ctx.week !== 2) return [];
    return amrapMiss(ctx, 'gzcl_drop', 0.05, (l, s, to) =>
      `${LIFT_NAMES[l]}: AMRAP de ${s.reps} repeticiones, por debajo del mínimo de ${s.plannedReps}. TM −5 % (${fmtKg(to)} kg) al iniciar el ciclo siguiente.`);
  },
};

const pb_amrap_floor: Rule = {
  id: 'pb_amrap_floor',
  events: ['week_close'],
  evaluate(ctx) {
    if (ctx.week !== 4) return [];
    const out: NewRec[] = [];
    for (const lift of LIFTS) {
      const s = weekSets(ctx).find((x) => x.exerciseId === lift && x.amrap && x.kind === 'main');
      if (s && s.reps < 3) {
        out.push({
          ...base(ctx, 'pb_amrap_floor'), target: { type: 'lift', id: lift, field: 'holdTm' }, from: false, to: true,
          text: `${LIFT_NAMES[lift]}: AMRAP de ${s.reps} repeticiones (menos de 3). El TM se mantiene.`,
        });
      }
    }
    return out;
  },
};

function fixedStep(id: string): Rule {
  return {
    id,
    events: ['cycle_close'],
    evaluate(ctx) {
      const out: NewRec[] = [];
      for (const lift of LIFTS) {
        if (liftDropped(ctx, lift)) continue;
        const cur = ctx.lifts[lift].tmKg;
        out.push({
          ...base(ctx, id), target: { type: 'lift', id: lift, field: 'tmKg' }, from: cur, to: cur + inc(lift),
          text: `${LIFT_NAMES[lift]}: incremento fijo de ciclo, TM + ${fmtKg(inc(lift))} kg.`,
        });
      }
      return out;
    },
  };
}

const fixed_drop: Rule = {
  id: 'fixed_drop',
  events: ['week_close'],
  evaluate(ctx) {
    if (ctx.week < 1 || ctx.week > 3) return [];
    return amrapMiss(ctx, 'fixed_drop', 0.1, (l, s, to) =>
      `${LIFT_NAMES[l]}: AMRAP de ${s.reps} repeticiones, por debajo del mínimo (${s.plannedReps}). TM −10 % (${fmtKg(to)} kg) el ciclo siguiente.`);
  },
};

const tm_reset_90: Rule = {
  id: 'tm_reset_90',
  events: ['week_close'],
  evaluate(ctx) {
    if (ctx.week < 1 || ctx.week > 3) return [];
    return amrapMiss(ctx, 'tm_reset_90', 0.1, (l, s, to) =>
      `${LIFT_NAMES[l]}: AMRAP de ${s.reps} repeticiones (mínimo ${s.plannedReps}). El TM queda en el 90 % (${fmtKg(to)} kg). Considera una semana de test del TM.`);
  },
};

const bbb_step: Rule = {
  id: 'bbb_step',
  events: ['cycle_close'],
  evaluate(ctx) {
    const arr = ctx.method.bbb?.pctByCycle;
    if (!arr?.length) return [];
    const supp = cycleSets(ctx).filter((s) => s.kind === 'supp');
    if (!supp.length || supp.some((s) => s.rir == null || s.rir < 3)) return [];
    const nextDefault = Math.min(arr.length - 1, ctx.cycle); // índice del ciclo siguiente
    const cur = ctx.program.bbbIndex ?? ctx.cycle - 1;
    const to = Math.min(arr.length - 1, Math.max(nextDefault, cur + 1) + 1);
    if (to <= nextDefault) return [];
    return [{
      ...base(ctx, 'bbb_step'), target: { type: 'program', id: ctx.program.id, field: 'bbbIndex' }, from: cur, to,
      text: `Todas las series suplementarias quedaron a RIR 3 o más: el BBB adelanta un escalón al ${fmtNum(arr[to], 2)} del TM.`,
    }];
  },
};

const factor_calibration: Rule = {
  id: 'factor_calibration',
  events: ['set_logged'],
  evaluate(ctx) {
    const s = ctx.set;
    if (!s || !ctx.session) return [];
    const ex = ctx.exercises[s.exerciseId];
    if (!ex || ex.role !== 'V' || !ex.ref) return [];
    if (s.kind !== 't2' || s.rmSet || s.pct == null || !s.refTm || s.rir == null || s.rir < 2 || s.rir > 3) return [];
    const first = ctx.session.sets.filter((x) => x.exerciseId === s.exerciseId && x.kind === 't2')[0];
    if (first && first.setIndex !== s.setIndex) return [];
    const fNew = Math.round((s.actualKg / (s.refTm * s.pct)) * 1000) / 1000;
    if (Math.abs(fNew - ex.factor) < 0.01 && !ex.startLoadFactor) return [];
    return [{
      ...base(ctx, 'factor_calibration'), target: { type: 'exercise', id: ex.id, field: 'factor' }, from: ex.factor, to: fNew,
      text: `${ex.name}: ${fmtKg(s.actualKg)} kg a RIR ${s.rir} ÷ (TM ${fmtKg(s.refTm)} × ${fmtNum(s.pct, 3)}) = f ${fmtNum(fNew, 3)}.`,
    }];
  },
};

const gzcl_factor: Rule = {
  id: 'gzcl_factor',
  events: ['cycle_close'],
  evaluate(ctx) {
    const out: NewRec[] = [];
    const byEx = new Map<string, SetLog[]>();
    for (const s of cycleSets(ctx).filter((x) => x.kind === 't2')) {
      byEx.set(s.exerciseId, [...(byEx.get(s.exerciseId) ?? []), s]);
    }
    for (const [id, sets] of byEx) {
      const ex = ctx.exercises[id];
      if (!ex || ex.role !== 'V' || sets.some((s) => s.rir == null)) continue;
      let delta = 0;
      if (sets.every((s) => s.rir! >= 3)) delta = 0.02;
      else if (sets.every((s) => s.rir! <= 1)) delta = -0.02;
      if (!delta) continue;
      const to = Math.round((ex.factor + delta) * 1000) / 1000;
      out.push({
        ...base(ctx, 'gzcl_factor'), target: { type: 'exercise', id, field: 'factor' }, from: ex.factor, to,
        text: `${ex.name}: todas las series de T2 a RIR ${delta > 0 ? '3 o más' : '0-1'}; f ${delta > 0 ? '+' : '−'} 0,02.`,
      });
    }
    return out;
  },
};

const pb_top_rir: Rule = {
  id: 'pb_top_rir',
  events: ['set_logged'],
  evaluate(ctx) {
    const s = ctx.set;
    if (!s || s.kind !== 'main' || s.plannedRir == null || s.rir == null || s.rir < 3 || s.pct == null) return [];
    const key = `${s.exerciseId}@${s.pct}`;
    const cur = ctx.program.loadAdjust?.[key] ?? 0;
    return [{
      ...base(ctx, 'pb_top_rir'), target: { type: 'program', id: ctx.program.id, field: 'loadAdjust', key }, from: cur, to: cur + 2.5,
      text: `${LIFT_NAMES[s.exerciseId as LiftId] ?? s.exerciseId}: serie top a RIR ${s.rir} (objetivo ${s.plannedRir}). +2,5 kg la próxima vez que aparezca el ${fmtNum(s.pct * 100, 1)} %.`,
    }];
  },
};

const double_progression: Rule = {
  id: 'double_progression',
  events: ['session_close'],
  evaluate(ctx) {
    const sess = ctx.session;
    if (!sess) return [];
    const out: NewRec[] = [];
    const groups = new Map<string, SetLog[]>();
    for (const s of sess.sets) {
      if (s.kind !== 'acc' && s.kind !== 'backoff') continue;
      const k = s.kind === 'backoff' ? `b:${s.exerciseId}@${s.pct}` : `a:${s.exerciseId}`;
      groups.set(k, [...(groups.get(k) ?? []), s]);
    }
    for (const [k, sets] of groups) {
      const top = (s: SetLog) => s.plannedRepsMax ?? s.plannedReps ?? s.reps;
      const ok = sets.every((s) => s.reps >= top(s) && (s.plannedRir == null || s.rir == null || s.rir >= s.plannedRir));
      if (!ok || sets.some((s) => !s.actualKg)) continue;
      if (k.startsWith('b:')) {
        if (sets.some((s) => s.rir == null || s.rir < 2)) continue;
        const s0 = sets[0];
        const key = `${s0.exerciseId}@${s0.pct}`;
        const cur = ctx.program.loadAdjust?.[key] ?? 0;
        out.push({
          ...base(ctx, 'double_progression'), target: { type: 'program', id: ctx.program.id, field: 'loadAdjust', key }, from: cur, to: cur + 2.5,
          text: `${LIFT_NAMES[s0.exerciseId as LiftId] ?? s0.exerciseId}: todas las series back-off completas a RIR 2 o más. +2,5 kg en ese porcentaje.`,
        });
        continue;
      }
      const ex = ctx.exercises[sets[0].exerciseId];
      if (!ex) continue;
      const kg = Math.max(...sets.map((s) => s.actualKg));
      const step = ex.incrementKg ?? 2.5;
      const low = sets[0].plannedReps ?? ex.defaults?.reps[0];
      out.push({
        ...base(ctx, 'double_progression'), target: { type: 'exercise', id: ex.id, field: 'nextLoadKg' }, from: ex.nextLoadKg ?? kg, to: kg + step,
        text: `${ex.name}: todas las series en el tope del rango${sets[0].plannedRir != null ? ` con RIR ${sets[0].plannedRir}` : ''}. Próxima vez ${fmtKg(kg + step)} kg${low ? ` a ${low} repeticiones` : ''}.`,
      });
    }
    return out;
  },
};

const tm_raise_prompt: Rule = {
  id: 'tm_raise_prompt',
  events: ['set_logged'],
  evaluate(ctx) {
    const s = ctx.set;
    if (!s || !s.amrap || s.kind !== 'main' || s.reps <= 12) return [];
    const lift = s.exerciseId as LiftId;
    if (!LIFTS.includes(lift)) return [];
    const cur = ctx.lifts[lift].tmKg;
    const to = Math.max(cur, roundTo(e1rmWithRir(s.actualKg, s.reps, s.rir) * ctx.tmPct, ctx.roundingKg));
    if (to === cur) return [];
    return [{
      ...base(ctx, 'tm_raise_prompt'), target: { type: 'lift', id: lift, field: 'tmKg' }, from: cur, to,
      text: `${LIFT_NAMES[lift]}: AMRAP de ${s.reps} repeticiones (más de 12). Propuesta de subir el TM; decides tú.`,
    }];
  },
};

const rm_test_weeks: Rule = {
  id: 'rm_test_weeks',
  events: ['week_close'],
  evaluate(ctx) {
    if (ctx.week !== 6 && ctx.week !== 12) return [];
    const sets = weekSets(ctx).filter((s) => LIFTS.includes(s.exerciseId as LiftId) && (s.rmSet || s.kind === 'test'));
    return testToRm(ctx, 'rm_test_weeks', sets);
  },
};

const stall_detect: Rule = {
  id: 'stall_detect',
  events: ['cycle_close'],
  evaluate(ctx) {
    const out: NewRec[] = [];
    if (ctx.cycle < 3) return out;
    const score = (sets: SetLog[]) =>
      sets.length ? Math.max(...sets.map((s) => (s.actualKg > 0 ? e1rmWithRir(s.actualKg, s.reps, s.rir) : s.reps + (s.rir ?? 0)))) : null;
    for (const ex of Object.values(ctx.exercises)) {
      if (ex.role === 'P' || ex.status === 'stalled') continue;
      if (ex.rotatedAtCycle != null && ctx.cycle - ex.rotatedAtCycle < 2) continue; // rotation_lock
      const per = [ctx.cycle - 2, ctx.cycle - 1, ctx.cycle].map((c) =>
        score(setsOf(ctx, (s) => s.cycle === c).filter((s) => s.exerciseId === ex.id)));
      if (per.some((x) => x == null)) continue;
      const [a, b, c] = per as number[];
      if (b <= a + 1e-6 && c <= b + 1e-6) {
        out.push({
          ...base(ctx, 'stall_detect'), target: { type: 'exercise', id: ex.id, field: 'status' }, from: ex.status ?? 'ok', to: 'stalled',
          text: `${ex.name}: dos ciclos seguidos sin subir carga ni repeticiones al mismo RIR. Se propone rotarlo.`,
        });
      }
    }
    return out;
  },
};

export const RULES: Record<string, Rule> = Object.fromEntries(
  [
    tm_from_test, dup_block, tm_from_amrap, gzcl_drop, pb_amrap_floor, fixedStep('fixed_increment'), fixed_drop, bbb_step,
    factor_calibration, gzcl_factor, pb_top_rir, double_progression, fixedStep('tm_fixed_step'), tm_reset_90,
    tm_raise_prompt, rm_test_weeks, stall_detect,
  ].map((r) => [r.id, r]),
);

/** Reglas sin evaluación propia (configuración). */
export const CONFIG_RULES = ['bbb_fixed_pct', 'rm_first_set'];

/** Evalúa las reglas del método (más stall_detect, común a todos) para un evento. */
export function evaluateRules(ctx: RuleContext, event: RuleEvent): NewRec[] {
  const ids = [...ctx.method.rules, 'stall_detect'];
  const out: NewRec[] = [];
  for (const id of ids) {
    const r = RULES[id];
    if (!r || !r.events.includes(event)) continue;
    out.push(...r.evaluate(ctx, event));
  }
  return out;
}

export const RULE_NAMES: Record<string, string> = {
  tm_from_test: 'TM desde la semana de test',
  dup_block: 'Bloqueo de subida (DUP)',
  tm_from_amrap: 'TM desde la mejor AMRAP',
  gzcl_drop: 'Bajada GZCL',
  pb_amrap_floor: 'Suelo de AMRAP',
  fixed_increment: 'Incremento fijo',
  fixed_drop: 'Bajada por AMRAP fallida',
  bbb_step: 'Escalón del BBB',
  factor_calibration: 'Calibración del factor f',
  gzcl_factor: 'Ajuste del factor f (GZCL)',
  pb_top_rir: 'Serie top con RIR sobrante',
  double_progression: 'Doble progresión',
  tm_fixed_step: 'Incremento fijo (original)',
  tm_reset_90: 'Reinicio al 90 % (original)',
  bbb_fixed_pct: 'Porcentaje BBB fijo',
  tm_raise_prompt: 'Propuesta de subir TM',
  rm_first_set: 'Primera serie al RM',
  rm_test_weeks: 'Test de 1RM (semanas 6 y 12)',
  stall_detect: 'Estancamiento',
  vo2_progress: 'Progreso 4×4',
  vo2_fatigue: 'Fatiga 4×4',
  z2_extend: 'Alargar zona 2',
  z2_drift: 'Deriva de FC en zona 2',
  hrmax_update: 'Nueva FCmáx',
  cooper_reminder: 'Recordatorio de Cooper',
};
