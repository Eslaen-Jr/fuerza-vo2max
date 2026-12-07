import { DEFAULT_CARDIO } from '../engine/cardio';
import { computeTM } from '../engine/math';
import { LIFTS, type LiftId, type LiftState, type Profile, type ProgramInstance } from '../engine/types';
import { FACTORY_LIBRARY, factoryMethod } from '../methods';
import { todayISO, uid, type AppDB } from './index';

export const DEFAULT_RM: Record<LiftId, number> = { squat: 130, bench: 120, deadlift: 150, press: 75 };

export function defaultProfile(): Profile {
  return {
    age: 25, bodyWeightKg: 73, roundingKg: 2.5, tmPct: 0.9, theme: 'auto', applyMode: 'confirm',
    cardio: structuredClone(DEFAULT_CARDIO), z2TargetMin: 40,
    cooperCategories: { belowAverage: 42, average: 46, good: 52, excellent: 57 }, setupDone: false,
  };
}

export function makeLifts(rm: Record<LiftId, number>, tmPct = 0.9, step = 2.5, date = todayISO()): LiftState[] {
  return LIFTS.map((id) => {
    const tm = computeTM(rm[id], tmPct, step);
    return { id, rmKg: rm[id], tmKg: tm, tmOverride: false, history: [{ date, rmKg: rm[id], tmKg: tm, reason: 'Valores iniciales' }] };
  });
}

export function makeProgram(methodId: string, startWeek = 1, cycle = 1): ProgramInstance {
  const method = factoryMethod(methodId);
  if (!method) throw new Error(`Método desconocido: ${methodId}`);
  return {
    id: uid(), baseMethodId: methodId, method, cycle, week: startWeek, startedAt: new Date().toISOString(), status: 'active',
    edits: [], clusterSlots: {}, subs: {}, loadAdjust: {}, weekOverrides: {}, holdTm: {},
  };
}

export interface FirstRunInput {
  rm: Record<LiftId, number>;
  bodyWeightKg: number;
  age: number;
  methodId: string;
}

export async function seed(db: AppDB, input: FirstRunInput): Promise<void> {
  const profile = { ...defaultProfile(), age: input.age, bodyWeightKg: input.bodyWeightKg, setupDone: true };
  await db.transaction('rw', [db.kv, db.lifts, db.exercises, db.programs], async () => {
    await db.putProfile(profile);
    await db.lifts.bulkPut(makeLifts(input.rm, profile.tmPct, profile.roundingKg));
    const existing = new Set((await db.exercises.toArray()).map((e) => e.id));
    await db.exercises.bulkPut(FACTORY_LIBRARY.filter((e) => !existing.has(e.id)).map((e) => structuredClone(e)));
    if ((await db.programs.where('status').equals('active').count()) === 0) await db.programs.put(makeProgram(input.methodId));
  });
}
