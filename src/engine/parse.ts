// Lenguaje de series y de slots.
import { LIFTS, type LiftId } from './types';

export interface ParsedSet {
  count: number;
  reps: number;
  amrap: boolean;
  pct: number;
  rir?: number;
  /** Sobre qué se calcula: TM, peso de la primera serie del día (of1st) o mismo peso (same). */
  base: 'tm' | 'first' | 'same';
  /** Serie al RM indicado (p. ej. 10RM). */
  rm: boolean;
  clusters: number[] | null;
  intraRestSec?: number;
}

const SET_RE =
  /^(\d+)x(?:(\d+)|(\d*)\((\d+(?:\+\d+)+)\))(rm)?(\+)?@(same|\d*\.?\d+)(of1st)?(?:rir(\d+))?(?:c(\d+))?$/;

/**
 * "4x5@0.87", "1x3+@1.00" (AMRAP), "1x6@0.89rir2", "1x10rm@0.75", "3x10+@same",
 * "4x3@0.85of1st", "3x(1+1+1)@1.00c20", "4x5(2+3)@0.87c25".
 */
export function parseSet(s: string): ParsedSet {
  const str = s.trim().replace(/\s+/g, '').replace(',', '.');
  const m = SET_RE.exec(str);
  if (!m) throw new Error(`Serie no válida: "${s}". Formato esperado, por ejemplo, 4x5@0.87`);
  const [, countS, repsS, explicitReps, clusterS, rmS, plusS, pctS, of1st, rirS, cS] = m;
  const count = Number(countS);
  let reps: number;
  let clusters: number[] | null = null;
  if (clusterS) {
    clusters = clusterS.split('+').map(Number);
    const sum = clusters.reduce((a, b) => a + b, 0);
    if (explicitReps && Number(explicitReps) !== sum) {
      throw new Error(`Los bloques del cluster (${clusters.join('+')} = ${sum}) no suman las repeticiones (${explicitReps}).`);
    }
    if (clusters.some((c) => c <= 0)) throw new Error('Los bloques del cluster deben ser mayores que 0.');
    reps = sum;
  } else {
    reps = Number(repsS);
  }
  if (count <= 0) throw new Error(`La serie "${s}" debe tener al menos 1 serie.`);
  if (reps <= 0) throw new Error(`La serie "${s}" debe tener al menos 1 repetición.`);
  const isSame = pctS === 'same';
  const out: ParsedSet = {
    count,
    reps,
    amrap: !!plusS,
    pct: isSame ? 1 : Number(pctS),
    base: isSame ? 'same' : of1st ? 'first' : 'tm',
    rm: !!rmS,
    clusters,
  };
  if (rirS != null) out.rir = Number(rirS);
  if (clusters) out.intraRestSec = cS != null ? Number(cS) : 25;
  return out;
}

export function serializeSet(p: ParsedSet): string {
  const pct = p.base === 'same' ? 'same' : trimPct(p.pct);
  const repsPart = p.clusters ? `(${p.clusters.join('+')})` : String(p.reps);
  let s = `${p.count}x${repsPart}${p.rm ? 'rm' : ''}${p.amrap ? '+' : ''}@${pct}${p.base === 'first' ? 'of1st' : ''}`;
  if (p.rir != null) s += `rir${p.rir}`;
  if (p.clusters) s += `c${p.intraRestSec ?? 25}`;
  return s;
}

function trimPct(x: number): string {
  // 1 -> "1.00", 0.87 -> "0.87", 0.835 -> "0.835"
  const s = x.toFixed(3).replace(/0$/, '');
  return s;
}

/** División estándar en bloques. */
export function clusterSplit(reps: number): number[] {
  if (reps === 3) return [1, 1, 1];
  const a = Math.ceil(reps / 2);
  return [a, reps - a];
}

export interface ClusterOptions { intraRestSec?: number; isTest?: boolean; isAcc?: boolean }

/** Convierte una serie tradicional en cluster sin cambiar repeticiones totales ni carga. */
export function toCluster(set: ParsedSet | string, opts: ClusterOptions | number = {}): ParsedSet {
  const p = typeof set === 'string' ? parseSet(set) : { ...set };
  const o: ClusterOptions = typeof opts === 'number' ? { intraRestSec: opts } : opts;
  if (p.clusters) return p;
  if (p.reps <= 2 || p.amrap || p.rm || o.isTest || o.isAcc) return p;
  return { ...p, clusters: clusterSplit(p.reps), intraRestSec: o.intraRestSec ?? 25 };
}

export const toClusterStr = (s: string, opts?: ClusterOptions | number) => serializeSet(toCluster(s, opts));

// ---------- Slots ----------

export type Slot =
  | { type: 'main'; lift: LiftId }
  | { type: 'tier'; exerciseId: string; key: string }
  | { type: 'supp'; exerciseId: string; lift: LiftId; sets: number; reps: number }
  | { type: 'acc'; exerciseId: string; sets?: number; repsMin?: number; repsMax?: number; rir?: number }
  | { type: 'cardio'; kind: 'vo2_4x4' | 'zone2' };

const isLift = (x: string): x is LiftId => (LIFTS as string[]).includes(x);

export function parseSlot(s: string): Slot {
  const parts = s.trim().split(':');
  const kind = parts[0];
  switch (kind) {
    case 'main': {
      if (parts.length !== 2 || !isLift(parts[1])) throw new Error(`Slot main no válido: "${s}"`);
      return { type: 'main', lift: parts[1] };
    }
    case 'tier': {
      if (parts.length !== 3 || !parts[1] || !parts[2]) throw new Error(`Slot tier no válido: "${s}" (tier:<ejercicio>:<clave>)`);
      return { type: 'tier', exerciseId: parts[1], key: parts[2] };
    }
    case 'supp': {
      const m = parts.length === 4 ? /^(\d+)x(\d+)$/.exec(parts[3]) : null;
      if (!m || !isLift(parts[2])) throw new Error(`Slot supp no válido: "${s}" (supp:<ejercicio>:<levantamiento>:<series>x<reps>)`);
      return { type: 'supp', exerciseId: parts[1], lift: parts[2], sets: Number(m[1]), reps: Number(m[2]) };
    }
    case 'acc': {
      if (parts.length < 2 || parts.length > 3 || !parts[1]) throw new Error(`Slot acc no válido: "${s}"`);
      if (parts.length === 2) return { type: 'acc', exerciseId: parts[1] };
      const m = /^(\d+)x(\d+)(?:-(\d+))?(?:@rir(\d+))?$/.exec(parts[2]);
      if (!m) throw new Error(`Detalle de accesorio no válido: "${parts[2]}" (por ejemplo 3x8-12@rir2)`);
      const out: Slot = { type: 'acc', exerciseId: parts[1], sets: Number(m[1]), repsMin: Number(m[2]), repsMax: Number(m[3] ?? m[2]) };
      if (m[4] != null) out.rir = Number(m[4]);
      if (out.repsMax! < out.repsMin!) throw new Error(`Rango de repeticiones invertido en "${s}"`);
      return out;
    }
    case 'cardio': {
      if (parts[1] !== 'vo2_4x4' && parts[1] !== 'zone2') throw new Error(`Slot cardio no válido: "${s}"`);
      return { type: 'cardio', kind: parts[1] };
    }
    default:
      throw new Error(`Tipo de slot desconocido: "${s}"`);
  }
}

export function serializeSlot(sl: Slot): string {
  switch (sl.type) {
    case 'main': return `main:${sl.lift}`;
    case 'tier': return `tier:${sl.exerciseId}:${sl.key}`;
    case 'supp': return `supp:${sl.exerciseId}:${sl.lift}:${sl.sets}x${sl.reps}`;
    case 'acc': {
      if (sl.sets == null) return `acc:${sl.exerciseId}`;
      const range = sl.repsMax != null && sl.repsMax !== sl.repsMin ? `${sl.repsMin}-${sl.repsMax}` : `${sl.repsMin}`;
      return `acc:${sl.exerciseId}:${sl.sets}x${range}${sl.rir != null ? `@rir${sl.rir}` : ''}`;
    }
    case 'cardio': return `cardio:${sl.kind}`;
  }
}

/** Devuelve el id del ejercicio de un slot (para main, el levantamiento). */
export function slotExerciseId(sl: Slot): string | null {
  switch (sl.type) {
    case 'main': return sl.lift;
    case 'cardio': return null;
    default: return sl.exerciseId;
  }
}

export function withSlotExercise(s: string, exerciseId: string): string {
  const sl = parseSlot(s);
  if (sl.type === 'main' || sl.type === 'cardio') return s;
  return serializeSlot({ ...sl, exerciseId } as Slot);
}
