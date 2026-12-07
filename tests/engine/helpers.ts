import { computeTM } from '../../src/engine/math';
import { FACTORY_LIBRARY, factoryMethod } from '../../src/methods';
import type { DayKey, Exercise, LiftId, LiftState, ProgramInstance } from '../../src/engine/types';
import type { PlanContext } from '../../src/engine/load';

export const RM: Record<LiftId, number> = { squat: 130, bench: 120, deadlift: 150, press: 75 };

export function lifts(): Record<LiftId, LiftState> {
  const out = {} as Record<LiftId, LiftState>;
  (Object.keys(RM) as LiftId[]).forEach((id) => {
    out[id] = { id, rmKg: RM[id], tmKg: computeTM(RM[id]), tmOverride: false, history: [] };
  });
  return out;
}

export function exercises(): Record<string, Exercise> {
  return Object.fromEntries(FACTORY_LIBRARY.map((e) => [e.id, structuredClone(e)]));
}

export function program(methodId: string, cycle = 1, week = 1): ProgramInstance {
  const method = factoryMethod(methodId)!;
  return {
    id: 'p1', baseMethodId: methodId, method, cycle, week, startedAt: '2026-01-05', status: 'active', edits: [],
    clusterSlots: {}, subs: {}, loadAdjust: {}, weekOverrides: {}, holdTm: {},
  };
}

export function ctx(methodId: string, week: number, day: DayKey, extra: Partial<PlanContext> = {}): PlanContext {
  const p = program(methodId, 1, week);
  return {
    method: p.method, program: p, cycle: 1, week, day, lifts: lifts(), exercises: exercises(), roundingKg: 2.5, ...extra,
  };
}
