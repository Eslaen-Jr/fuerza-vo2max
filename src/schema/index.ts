import { z } from 'zod';
import { parseSet, parseSlot } from '../engine/parse';
import type { Method } from '../engine/types';

export const LiftIdSchema = z.enum(['squat', 'bench', 'deadlift', 'press']);
export const RoleSchema = z.enum(['P', 'V', 'C', 'TH', 'TV', 'H', 'L', 'A', 'K', 'G']);
export const DayKeySchema = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);

export const ExerciseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: RoleSchema,
  ref: LiftIdSchema.optional(),
  factor: z.number().positive().default(1),
  factorHistory: z.array(z.object({ date: z.string(), f: z.number(), reason: z.string() })).default([]),
  free: z.boolean(),
  defaults: z.object({ sets: z.number().int().positive(), reps: z.tuple([z.number().int().positive(), z.number().int().positive()]), rir: z.number().int().min(0).optional() }).optional(),
  custom: z.boolean().default(false),
  notes: z.string().optional(),
  altIds: z.array(z.string()).default([]),
  fatigueNote: z.string().optional(),
  roundingKg: z.number().positive().optional(),
  incrementKg: z.number().positive().optional(),
  nextLoadKg: z.number().optional(),
  status: z.enum(['ok', 'stalled', 'pain']).optional(),
  rotatedAtCycle: z.number().int().optional(),
  startLoadFactor: z.number().optional(),
});

export const LibrarySchema = z.array(ExerciseSchema);

const SetStr = z.string().refine((s) => { try { parseSet(s); return true; } catch { return false; } }, { message: 'Formato de serie no válido' });
const SlotStr = z.string().refine((s) => { try { parseSlot(s); return true; } catch { return false; } }, { message: 'Formato de slot no válido' });

export const MethodWeekSchema = z.object({
  w: z.number().int().positive(),
  label: z.string().optional(),
  main: z.record(z.string(), z.array(SetStr)),
  tiers: z.record(z.string(), z.array(SetStr)).optional(),
  noSupp: z.boolean().optional(),
  halveAccessories: z.boolean().optional(),
  gaps: z.array(z.string()).optional(),
  test: z.boolean().optional(),
});

export const MethodSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  variant: z.enum(['adapted', 'original', 'custom']),
  adaptedTo: z.string().optional(),
  basedOn: z.string().optional(),
  cycleWeeks: z.number().int().positive(),
  testWeek: z.object({ enabled: z.boolean(), everyCycles: z.number().int().positive().optional() }),
  rules: z.array(z.string()),
  tiers: z.record(z.string(), z.array(SetStr)).optional(),
  bbb: z.object({
    pctByCycle: z.array(z.number().min(0.3).max(1.15)).optional(),
    pct: z.number().min(0.3).max(1.15).optional(),
    allowedRange: z.tuple([z.number(), z.number()]).optional(),
    sets: z.string().optional(),
    bbbPairing: z.enum(['same', 'cross']).optional(),
    deload: z.string().optional(),
  }).optional(),
  dropBase: z.enum(['rm', 'tm']).optional(),
  rest: z.record(z.string(), z.tuple([z.number(), z.number()])).optional(),
  weeks: z.array(MethodWeekSchema).min(1),
  days: z.array(z.object({ day: DayKeySchema, slots: z.array(SlotStr) })),
  diffs: z.array(z.string()).optional(),
});

/** Validación completa de un método normalizado: esquema, porcentajes entre 0,3 y 1,15 y slots que apuntan a ejercicios existentes. */
export function validateMethod(m: Method, exerciseIds: Set<string>): string[] {
  const errors: string[] = [];
  const res = MethodSchema.safeParse(m);
  if (!res.success) {
    for (const i of res.error.issues) errors.push(`${i.path.join('.')}: ${i.message}`);
    return errors;
  }
  const checkSet = (s: string, where: string) => {
    try {
      const p = parseSet(s);
      if (p.base !== 'same' && (p.pct < 0.3 || p.pct > 1.15)) errors.push(`${where}: el porcentaje ${p.pct} está fuera de 0,3-1,15 ("${s}")`);
    } catch (e) {
      errors.push(`${where}: ${(e as Error).message}`);
    }
  };
  const tierKeys = new Set(Object.keys(m.tiers ?? {}));
  m.weeks.forEach((w) => {
    Object.entries(w.main).forEach(([k, arr]) => {
      if (!['all', 'squat', 'bench', 'deadlift', 'press'].includes(k)) errors.push(`Semana ${w.w}: clave principal desconocida "${k}"`);
      arr.forEach((s) => checkSet(s, `Semana ${w.w} · ${k}`));
    });
    Object.entries(w.tiers ?? {}).forEach(([k, arr]) => { tierKeys.add(k); arr.forEach((s) => checkSet(s, `Semana ${w.w} · ${k}`)); });
    (w.gaps ?? []).forEach((g) => tierKeys.add(g));
  });
  Object.entries(m.tiers ?? {}).forEach(([k, arr]) => arr.forEach((s) => checkSet(s, `Nivel ${k}`)));
  const seenDays = new Set<string>();
  m.days.forEach((d) => {
    if (seenDays.has(d.day)) errors.push(`El día ${d.day} aparece dos veces`);
    seenDays.add(d.day);
    d.slots.forEach((s) => {
      try {
        const sl = parseSlot(s);
        if (sl.type === 'tier' || sl.type === 'supp' || sl.type === 'acc') {
          if (!exerciseIds.has(sl.exerciseId)) errors.push(`${d.day}: el slot "${s}" apunta a un ejercicio inexistente (${sl.exerciseId})`);
        }
        if (sl.type === 'tier' && !tierKeys.has(sl.key)) errors.push(`${d.day}: el nivel "${sl.key}" no tiene series en ninguna semana`);
      } catch (e) {
        errors.push(`${d.day}: ${(e as Error).message}`);
      }
    });
  });
  if (m.weeks.length < m.cycleWeeks) errors.push(`El ciclo dice ${m.cycleWeeks} semanas pero hay ${m.weeks.length} definidas`);
  return errors;
}

// ---------- Respaldo ----------

const HistoryEntry = z.object({ date: z.string(), rmKg: z.number(), tmKg: z.number(), reason: z.string() });

export const ProfileSchema = z.object({
  age: z.number().int().min(10).max(100),
  bodyWeightKg: z.number().positive(),
  hrMaxMeasured: z.number().int().positive().optional(),
  roundingKg: z.number().positive(),
  tmPct: z.number().min(0.5).max(1),
  theme: z.enum(['auto', 'light', 'dark']),
  applyMode: z.enum(['confirm', 'auto_factors', 'off']).default('confirm'),
  cardio: z.any(),
  z2TargetMin: z.number().default(40),
  z2LastIncrease: z.string().optional(),
  vo2TargetPowerW: z.number().optional(),
  cooperCategories: z.object({ belowAverage: z.number(), average: z.number(), good: z.number(), excellent: z.number() }),
  setupDone: z.boolean().default(true),
});

export const LiftStateSchema = z.object({ id: LiftIdSchema, rmKg: z.number().positive(), tmKg: z.number().positive(), tmOverride: z.boolean(), history: z.array(HistoryEntry) });

const SetLogSchema = z.object({
  exerciseId: z.string(), slotKey: z.string().optional(), setIndex: z.number().int(),
  kind: z.enum(['main', 't2', 'supp', 'backoff', 'acc', 'test']),
  plannedKg: z.number().optional(), plannedReps: z.number().optional(), plannedRepsMax: z.number().optional(), plannedRir: z.number().optional(),
  pct: z.number().optional(), refTm: z.number().optional(), factor: z.number().optional(),
  actualKg: z.number(), reps: z.number(), rir: z.number().optional(), amrap: z.boolean().optional(), rmSet: z.boolean().optional(),
  clusterReps: z.array(z.number()).optional(), note: z.string().optional(),
});

export const SessionLogSchema = z.object({
  id: z.string(), programId: z.string(), date: z.string(), cycle: z.number().int(), week: z.number().int(), day: DayKeySchema,
  sets: z.array(SetLogSchema), sessionNote: z.string().optional(), tight: z.enum(['load', 'sets']).optional(), closed: z.boolean().optional(),
});

export const CardioLogSchema = z.object({
  id: z.string(), date: z.string(), kind: z.enum(['vo2_4x4', 'zone2', 'other']),
  durationMin: z.number().optional(), avgHr: z.number().optional(), peakHr: z.number().optional(), avgPowerW: z.number().optional(),
  rounds: z.array(z.object({ avgHr: z.number(), avgPowerW: z.number().optional() })).optional(),
  firstHalfHr: z.number().optional(), secondHalfHr: z.number().optional(), rpe: z.number().optional(), note: z.string().optional(),
});

export const CooperSchema = z.object({ id: z.string(), date: z.string(), distanceM: z.number().positive(), vo2max: z.number() });

export const ProgramSchema = z.object({
  id: z.string(), baseMethodId: z.string(), method: z.any(), cycle: z.number().int().positive(), week: z.number().int().positive(),
  startedAt: z.string(), status: z.enum(['active', 'archived']),
  edits: z.array(z.any()).default([]), clusterSlots: z.record(z.string(), z.boolean()).default({}),
  subs: z.record(z.string(), z.record(z.string(), z.string())).default({}), loadAdjust: z.record(z.string(), z.number()).default({}),
  bbbIndex: z.number().optional(), bbbPct: z.number().optional(), weekOverrides: z.record(z.string(), z.any()).default({}),
  holdTm: z.record(z.string(), z.boolean()).default({}), keepCardio: z.boolean().optional(),
});

export const BackupSchema = z.object({
  schemaVersion: z.number().int().positive(),
  exportedAt: z.string(),
  profile: ProfileSchema,
  lifts: z.array(LiftStateSchema),
  exercises: z.array(ExerciseSchema),
  programs: z.array(ProgramSchema),
  sessions: z.array(SessionLogSchema),
  cardio: z.array(CardioLogSchema),
  cooper: z.array(CooperSchema),
  recommendations: z.array(z.any()).default([]),
  rotations: z.array(z.any()).default([]),
});

export type BackupData = z.infer<typeof BackupSchema>;
