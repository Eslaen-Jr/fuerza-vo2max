// Tipos del dominio. El motor no depende de la interfaz.

export type LiftId = 'squat' | 'bench' | 'deadlift' | 'press';
export const LIFTS: LiftId[] = ['squat', 'bench', 'deadlift', 'press'];
export const LIFT_NAMES: Record<LiftId, string> = {
  squat: 'Sentadilla',
  bench: 'Banca',
  deadlift: 'Peso muerto',
  press: 'Press militar',
};
/** Levantamientos de tren inferior (incrementos de 5 kg). */
export const LOWER: LiftId[] = ['squat', 'deadlift'];

export type Role = 'P' | 'V' | 'C' | 'TH' | 'TV' | 'H' | 'L' | 'A' | 'K' | 'G';
export const ROLES: Role[] = ['P', 'V', 'C', 'TH', 'TV', 'H', 'L', 'A', 'K', 'G'];
export const ROLE_INFO: Record<Role, { name: string; requirements: string[] }> = {
  P: { name: 'Principal', requirements: ['Es uno de los cuatro levantamientos de competición', 'Su carga sale del TM'] },
  V: {
    name: 'Variante',
    requirements: [
      'Variante con barra de un levantamiento principal',
      'Su carga deriva del TM de ese levantamiento con un factor f',
      'Se puede cargar de forma progresiva en 2,5 kg',
    ],
  },
  C: { name: 'Complementario de pierna', requirements: ['Trabaja cuádriceps, glúteo o isquios', 'Estable y seguro cerca del fallo', 'Rango de 8 a 15 repeticiones'] },
  TH: { name: 'Tirón horizontal', requirements: ['Tirón con el torso apoyado o fijo', 'Rango de 6 a 12 repeticiones'] },
  TV: { name: 'Tirón vertical', requirements: ['Tirón de arriba hacia abajo', 'Permite progresar en carga o repeticiones'] },
  H: { name: 'Hombro posterior', requirements: ['Deltoides posterior y rotadores externos', 'Carga ligera y repeticiones altas'] },
  L: { name: 'Deltoides lateral', requirements: ['Abducción del hombro', 'Repeticiones altas (12 a 20)'] },
  A: { name: 'Aislamiento', requirements: ['Un solo grupo muscular (brazos, pecho, trapecio)', 'Fatiga sistémica baja'] },
  K: { name: 'Core', requirements: ['Flexión o antiextensión del tronco', 'Se puede progresar en carga o dificultad'] },
  G: { name: 'Gemelo', requirements: ['Extensión del tobillo con recorrido completo', 'Pausa abajo'] },
};

export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export const DAYS: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_NAMES: Record<DayKey, string> = {
  mon: 'Lunes', tue: 'Martes', wed: 'Miércoles', thu: 'Jueves', fri: 'Viernes', sat: 'Sábado', sun: 'Domingo',
};
export const DAY_SHORT: Record<DayKey, string> = {
  mon: 'Lu', tue: 'Ma', wed: 'Mi', thu: 'Ju', fri: 'Vi', sat: 'Sá', sun: 'Do',
};

export type ApplyMode = 'confirm' | 'auto_factors' | 'off';

export interface CardioConfig {
  vo2_4x4: {
    warmupMin: number; rounds: number; workMin: number; recoveryMin: number; cooldownMin: number;
    workHrPct: [number, number]; recoveryHrPct: [number, number];
  };
  zone2: { durationMin: [number, number]; hrPct: [number, number]; addMinEveryWeeks: number; maxMin: number };
  deloadRule: { enabled: boolean; day: DayKey; replaceWith: string };
}

export interface CooperCategories {
  belowAverage: number; // por debajo de este valor: bajo el promedio
  average: number;      // desde belowAverage hasta este (excl.): promedio
  good: number;
  excellent: number;    // desde aquí: superior
}

export interface Profile {
  age: number;
  bodyWeightKg: number;
  hrMaxMeasured?: number;
  roundingKg: number;
  tmPct: number;
  theme: 'auto' | 'light' | 'dark';
  applyMode: ApplyMode;
  cardio: CardioConfig;
  z2TargetMin: number;
  z2LastIncrease?: string;
  vo2TargetPowerW?: number;
  cooperCategories: CooperCategories;
  setupDone: boolean;
}

export interface HistoryEntry { date: string; rmKg: number; tmKg: number; reason: string }

export interface LiftState {
  id: LiftId;
  rmKg: number;
  tmKg: number;
  tmOverride: boolean;
  history: HistoryEntry[];
}

export interface Exercise {
  id: string;
  name: string;
  role: Role;
  ref?: LiftId;
  factor: number;
  factorHistory: { date: string; f: number; reason: string }[];
  free: boolean;
  defaults?: { sets: number; reps: [number, number]; rir?: number };
  custom: boolean;
  notes?: string;
  altIds: string[];
  fatigueNote?: string;
  roundingKg?: number;
  incrementKg?: number;
  /** Peso propuesto por doble progresión o rotación para la próxima vez. */
  nextLoadKg?: number;
  status?: 'ok' | 'stalled' | 'pain';
  /** Ciclo en que se rotó a este ejercicio (bloqueo de dos ciclos). */
  rotatedAtCycle?: number;
  /** Factor de arranque 0,95 tras una rotación de rol V, hasta calibrar. */
  startLoadFactor?: number;
}

// ---------- Métodos ----------

export interface MethodWeek {
  w: number;
  label?: string;
  main: Partial<Record<LiftId | 'all', string[]>>;
  tiers?: Record<string, string[]>;
  noSupp?: boolean;
  halveAccessories?: boolean;
  gaps?: string[];
  test?: boolean;
}

export interface MethodDay { day: DayKey; slots: string[] }

export interface Method {
  id: string;
  name: string;
  variant: 'adapted' | 'original' | 'custom';
  adaptedTo?: string;
  basedOn?: string;
  cycleWeeks: number;
  testWeek: { enabled: boolean; everyCycles?: number };
  rules: string[];
  tiers?: Record<string, string[]>;
  bbb?: {
    pctByCycle?: number[];
    pct?: number;
    allowedRange?: [number, number];
    sets?: string;
    bbbPairing?: 'same' | 'cross';
    deload?: string;
  };
  dropBase?: 'rm' | 'tm';
  rest?: Record<string, [number, number]>;
  weeks: MethodWeek[];
  days: MethodDay[];
  diffs?: string[];
}

// ---------- Programa y registro ----------

export interface MethodEdit { date: string; description: string; before: Method }

export interface WeekOverride {
  /** día original -> día en que se hace */
  moved?: Partial<Record<DayKey, DayKey>>;
  skipped?: DayKey[];
  repeated?: { from: DayKey; to: DayKey }[];
  deload?: boolean;
}

export interface ProgramInstance {
  id: string;
  baseMethodId: string;
  method: Method;
  cycle: number;
  week: number;
  startedAt: string;
  status: 'active' | 'archived';
  /** Historial de ediciones de la copia del método (deshacer). */
  edits: MethodEdit[];
  /** Interruptores de cluster por slot (clave: día:índice:slot). */
  clusterSlots: Record<string, boolean>;
  /** Sustituciones temporales: clave `${cycle}` o `${cycle}-${week}-${day}`, slotKey -> exerciseId. */
  subs: Record<string, Record<string, string>>;
  /** Ajustes de carga por levantamiento y porcentaje (pb_top_rir y back-off). */
  loadAdjust: Record<string, number>;
  /** Índice del porcentaje BBB fijado por la regla bbb_step. */
  bbbIndex?: number;
  /** Porcentaje BBB fijo elegido (5/3/1 original). */
  bbbPct?: number;
  weekOverrides: Record<string, WeekOverride>;
  /** Levantamientos con el TM retenido para el próximo ciclo. */
  holdTm: Partial<Record<LiftId, boolean>>;
  /** Mantener cardio del método adaptado en un método original. */
  keepCardio?: boolean;
}

export type SetKind = 'main' | 't2' | 'supp' | 'backoff' | 'acc' | 'test';

export interface SetLog {
  exerciseId: string;
  slotKey?: string;
  setIndex: number;
  kind: SetKind;
  plannedKg?: number;
  plannedReps?: number;
  plannedRepsMax?: number;
  plannedRir?: number;
  pct?: number;
  refTm?: number;
  factor?: number;
  actualKg: number;
  reps: number;
  rir?: number;
  amrap?: boolean;
  rmSet?: boolean;
  clusterReps?: number[];
  note?: string;
}

export interface SessionLog {
  id: string;
  programId: string;
  date: string;
  cycle: number;
  week: number;
  day: DayKey;
  sets: SetLog[];
  sessionNote?: string;
  tight?: 'load' | 'sets';
  closed?: boolean;
}

export interface CardioLog {
  id: string;
  date: string;
  kind: 'vo2_4x4' | 'zone2' | 'other';
  durationMin?: number;
  avgHr?: number;
  peakHr?: number;
  avgPowerW?: number;
  rounds?: { avgHr: number; avgPowerW?: number }[];
  firstHalfHr?: number;
  secondHalfHr?: number;
  rpe?: number;
  note?: string;
}

export interface CooperTest { id: string; date: string; distanceM: number; vo2max: number }

export type RecTarget =
  | { type: 'lift'; id: LiftId; field: 'tmKg' | 'rmKg' | 'holdTm' }
  | { type: 'exercise'; id: string; field: 'factor' | 'nextLoadKg' | 'status' }
  | { type: 'program'; id: string; field: 'bbbIndex' | 'loadAdjust'; key?: string }
  | { type: 'profile'; field: 'hrMaxMeasured' | 'z2TargetMin' | 'vo2TargetPowerW' }
  | { type: 'info' };

export interface Recommendation {
  id: string;
  ruleId: string;
  target: RecTarget;
  from?: number | string | boolean;
  to?: number | string | boolean;
  text: string;
  /** Se aplica al iniciar el ciclo siguiente. */
  deferred?: boolean;
  /** Para recomendaciones de RM: el TM no puede subir (retención activa al evaluarse). */
  hold?: boolean;
  status: 'pending' | 'applied' | 'ignored' | 'scheduled';
  createdAt: string;
  decidedAt?: string;
  programId?: string;
  cycle?: number;
  week?: number;
}

export interface RotationEvent {
  id: string;
  date: string;
  slotKey: string;
  fromId: string;
  toId: string;
  reason: 'stall' | 'pain' | 'manual';
  cycle: number;
  startLoadFactor?: number;
}
