import { describe, expect, it } from 'vitest';
import { evaluateRules, RULES, type RuleContext } from '../../src/engine/rules';
import { applyRecommendation } from '../../src/engine/rules/apply';
import { evaluateCardio, cooperReminder, DEFAULT_CARDIO } from '../../src/engine/cardio';
import type { Profile, Recommendation, SessionLog, SetLog } from '../../src/engine/types';
import { exercises, lifts, program } from './helpers';

const profile: Profile = {
  age: 25, bodyWeightKg: 73, roundingKg: 2.5, tmPct: 0.9, theme: 'auto', applyMode: 'confirm', cardio: DEFAULT_CARDIO,
  z2TargetMin: 40, cooperCategories: { belowAverage: 42, average: 46, good: 52, excellent: 57 }, setupDone: true,
};

function rc(methodId: string, sessions: SessionLog[], week = 1, extra: Partial<RuleContext> = {}): RuleContext {
  const p = program(methodId, 1, week);
  return {
    method: p.method, program: p, lifts: lifts(), exercises: exercises(), sessions, tmPct: 0.9, roundingKg: 2.5, cycle: 1, week, ...extra,
  };
}

const sess = (week: number, sets: Partial<SetLog>[], day: SessionLog['day'] = 'mon'): SessionLog => ({
  id: `s${week}${day}`, programId: 'p1', date: '2026-01-05', cycle: 1, week, day,
  sets: sets.map((s, i) => ({ setIndex: i, exerciseId: 'squat', kind: 'main', actualKg: 100, reps: 5, ...s } as SetLog)),
});

describe('Reglas de progresión', () => {
  it('tm_reset_90 sobre el TM de sentadilla = 105', () => {
    const recs = RULES.tm_reset_90.evaluate(rc('original_five31_bbb', [sess(1, [{ amrap: true, reps: 4, plannedReps: 5 }])]), 'week_close');
    expect(recs[0]).toMatchObject({ to: 105, deferred: true });
  });

  it('fixed_drop: AMRAP por debajo del mínimo => TM −10 %', () => {
    const recs = RULES.fixed_drop.evaluate(rc('five31_bbb', [sess(2, [{ amrap: true, reps: 2, plannedReps: 3 }])], 2), 'week_close');
    expect(recs).toHaveLength(1);
    expect(recs[0].to).toBe(105);
  });

  it('fixed_increment: +5 tren inferior, +2,5 superior, salvo bajada programada', () => {
    const existing: Recommendation[] = [{
      id: 'r', ruleId: 'fixed_drop', target: { type: 'lift', id: 'bench', field: 'tmKg' }, to: 97.5, deferred: true,
      status: 'scheduled', createdAt: '', programId: 'p1', cycle: 1, text: '',
    }];
    const recs = RULES.fixed_increment.evaluate(rc('five31_bbb', [], 4, { existing }), 'cycle_close');
    const by = Object.fromEntries(recs.map((r) => [(r.target as any).id, r.to]));
    expect(by).toEqual({ squat: 122.5, deadlift: 140, press: 70 });
  });

  it('tm_from_amrap: 90 % del RM estimado con tope', () => {
    // 100 × 8 => e1rm 126,67 => 90 % = 114 → 115 < actual 117,5 → sin cambio
    expect(RULES.tm_from_amrap.evaluate(rc('gzcl', [sess(1, [{ amrap: true, reps: 8, actualKg: 100 }])]), 'cycle_close')).toHaveLength(0);
    // 115 × 6 => 138 => 124,2 => tope +5 = 122,5
    const r = RULES.tm_from_amrap.evaluate(rc('gzcl', [sess(1, [{ amrap: true, reps: 6, actualKg: 115 }])]), 'cycle_close');
    expect(r[0].to).toBe(122.5);
  });

  it('gzcl_drop: TM −5 %', () => {
    const r = RULES.gzcl_drop.evaluate(rc('gzcl', [sess(1, [{ amrap: true, reps: 2, plannedReps: 3 }])]), 'week_close');
    expect(r[0].to).toBe(112.5);
  });

  it('factor_calibration: f = peso ÷ (TM × porcentaje) con RIR 2-3', () => {
    const s = { exerciseId: 'rdl', kind: 't2', setIndex: 0, actualKg: 95, reps: 8, rir: 2, pct: 0.8, refTm: 135 } as SetLog;
    const session = sess(1, []);
    session.sets = [s];
    const r = RULES.factor_calibration.evaluate(rc('gzcl', [session], 1, { session, set: s }), 'set_logged');
    expect(r[0].to).toBeCloseTo(0.88, 3);
    const s2 = { ...s, rir: 0 };
    expect(RULES.factor_calibration.evaluate(rc('gzcl', [session], 1, { session, set: s2 }), 'set_logged')).toHaveLength(0);
  });

  it('pb_top_rir: +2,5 kg la próxima vez con RIR ≥ 3', () => {
    const s = { exerciseId: 'squat', kind: 'main', setIndex: 0, actualKg: 105, reps: 6, rir: 3, plannedRir: 2, pct: 0.89 } as SetLog;
    const r = RULES.pb_top_rir.evaluate(rc('powerbuilding', [], 1, { set: s }), 'set_logged');
    expect(r[0]).toMatchObject({ to: 2.5, target: { field: 'loadAdjust', key: 'squat@0.89' } });
  });

  it('double_progression: todas las series en el tope del rango', () => {
    const session = sess(1, [
      { exerciseId: 'hack_squat', kind: 'acc', actualKg: 80, reps: 12, plannedReps: 10, plannedRepsMax: 12, rir: 2, plannedRir: 2 },
      { exerciseId: 'hack_squat', kind: 'acc', actualKg: 80, reps: 12, plannedReps: 10, plannedRepsMax: 12, rir: 2, plannedRir: 2 },
    ]);
    const r = RULES.double_progression.evaluate(rc('gzcl', [session], 1, { session }), 'session_close');
    expect(r[0]).toMatchObject({ to: 82.5, target: { type: 'exercise', id: 'hack_squat', field: 'nextLoadKg' } });
  });

  it('bbb_step: un escalón antes si todo el suplementario quedó a RIR ≥ 3', () => {
    const r = RULES.bbb_step.evaluate(rc('five31_bbb', [sess(1, [{ kind: 'supp', exerciseId: 'rdl', rir: 3, reps: 8 }])], 4), 'cycle_close');
    expect(r[0].to).toBe(2);
  });

  it('dup_block: última serie al 100 % a RIR 0 retiene el TM', () => {
    const r = RULES.dup_block.evaluate(rc('dup_peak', [sess(3, [{ pct: 1, rir: 0, reps: 3, plannedReps: 3 }])], 3), 'week_close');
    expect(r[0]).toMatchObject({ target: { field: 'holdTm' }, to: true });
  });

  it('tm_from_test: single con RIR 0 = RM, TM al 90 %', () => {
    const r = RULES.tm_from_test.evaluate(rc('dup_peak', [sess(6, [{ kind: 'test', actualKg: 140, reps: 1, rir: 0 }])], 6), 'week_close');
    expect(r[0]).toMatchObject({ to: 140, target: { field: 'rmKg' } });
    const st = { lifts: lifts(), exercises: exercises(), profile };
    const res = applyRecommendation(st, { ...r[0], id: 'x', status: 'pending', createdAt: '' } as Recommendation, '2026-02-01');
    expect(res.lifts![0]).toMatchObject({ rmKg: 140, tmKg: 125 });
    expect(res.lifts![0].history).toHaveLength(1);
  });

  it('evaluateRules solo usa las reglas del método', () => {
    const recs = evaluateRules(rc('five31_bbb', [], 4), 'cycle_close');
    expect(recs.every((r) => ['fixed_increment', 'bbb_step', 'stall_detect'].includes(r.ruleId))).toBe(true);
  });

  it('stall_detect: dos ciclos sin progreso', () => {
    const mk = (cycle: number, kg: number): SessionLog => ({
      id: `c${cycle}`, programId: 'p1', date: '2026-01-01', cycle, week: 1, day: 'mon',
      sets: [{ exerciseId: 'hip_thrust', kind: 'acc', setIndex: 0, actualKg: kg, reps: 10, rir: 2 }],
    });
    const c = rc('gzcl', [mk(1, 100), mk(2, 100), mk(3, 100)], 5, { cycle: 3 });
    expect(RULES.stall_detect.evaluate(c, 'cycle_close').map((r) => (r.target as any).id)).toEqual(['hip_thrust']);
    c.exercises.hip_thrust.rotatedAtCycle = 2;
    expect(RULES.stall_detect.evaluate(c, 'cycle_close')).toHaveLength(0);
  });
});

describe('Reglas de cardio', () => {
  it('hrmax_update', () => {
    const log = { id: 'a', date: '2026-01-05', kind: 'vo2_4x4' as const, peakHr: 195 };
    const r = evaluateCardio(log, [log], profile, '2026-01-05');
    expect(r.find((x) => x.ruleId === 'hrmax_update')?.to).toBe(195);
  });

  it('vo2_progress y vo2_fatigue', () => {
    const mk = (id: string, p: number[]) => ({ id, date: `2026-01-0${id}`, kind: 'vo2_4x4' as const, rounds: p.map((w) => ({ avgHr: 175, avgPowerW: w })) });
    const a = mk('1', [200, 198, 197, 196]), b = mk('2', [202, 200, 199, 198]);
    expect(evaluateCardio(b, [a, b], profile, '2026-01-02').some((r) => r.ruleId === 'vo2_progress')).toBe(true);
    const c = mk('3', [200, 190, 185, 180]), d = mk('4', [200, 190, 184, 182]);
    expect(evaluateCardio(d, [c, d], profile, '2026-01-04').some((r) => r.ruleId === 'vo2_fatigue')).toBe(true);
  });

  it('z2_drift y z2_extend', () => {
    const log = { id: 'z', date: '2026-02-01', kind: 'zone2' as const, firstHalfHr: 125, secondHalfHr: 128 };
    const first = { id: 'z0', date: '2026-01-01', kind: 'zone2' as const };
    const r = evaluateCardio(log, [first, log], profile, '2026-02-01');
    expect(r.find((x) => x.ruleId === 'z2_drift')?.text).toMatch(/bien dosificada/);
    expect(r.find((x) => x.ruleId === 'z2_extend')?.to).toBe(45);
  });

  it('cooper_reminder a las 8 semanas', () => {
    expect(cooperReminder([{ id: '1', date: '2026-01-01', distanceM: 2600, vo2max: 46.84 }], '2026-02-01')).toBeNull();
    expect(cooperReminder([{ id: '1', date: '2026-01-01', distanceM: 2600, vo2max: 46.84 }], '2026-03-01')).not.toBeNull();
  });
});
