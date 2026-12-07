// Cardio: zonas, fases del 4×4 y reglas.
import { fmtNum, hrDrift, hrMax, hrZone } from './math';
import type { CardioConfig, CardioLog, CooperTest, Profile, Recommendation } from './types';

export const DEFAULT_CARDIO: CardioConfig = {
  vo2_4x4: { warmupMin: 10, rounds: 4, workMin: 4, recoveryMin: 3, cooldownMin: 5, workHrPct: [0.9, 0.95], recoveryHrPct: [0.6, 0.7] },
  zone2: { durationMin: [40, 50], hrPct: [0.6, 0.7], addMinEveryWeeks: 2, maxMin: 60 },
  deloadRule: { enabled: true, day: 'sat', replaceWith: 'cardio:zone2' },
};

export function zones(profile: Pick<Profile, 'age' | 'hrMaxMeasured' | 'cardio'>) {
  const max = hrMax(profile.age, profile.hrMaxMeasured);
  const c = profile.cardio;
  return {
    max,
    z2: hrZone(max, c.zone2.hrPct[0], c.zone2.hrPct[1]),
    work: hrZone(max, c.vo2_4x4.workHrPct[0], c.vo2_4x4.workHrPct[1]),
    recovery: hrZone(max, c.vo2_4x4.recoveryHrPct[0], c.vo2_4x4.recoveryHrPct[1]),
  };
}

export interface Phase { name: string; kind: 'warmup' | 'work' | 'recovery' | 'cooldown'; sec: number; hr: [number, number]; round?: number }

export function vo2Phases(cfg: CardioConfig['vo2_4x4'], z: ReturnType<typeof zones>): Phase[] {
  const out: Phase[] = [{ name: 'Calentamiento', kind: 'warmup', sec: cfg.warmupMin * 60, hr: z.recovery }];
  for (let r = 1; r <= cfg.rounds; r++) {
    out.push({ name: `Trabajo ${r}/${cfg.rounds}`, kind: 'work', sec: cfg.workMin * 60, hr: z.work, round: r });
    if (r < cfg.rounds) out.push({ name: `Recuperación ${r}`, kind: 'recovery', sec: cfg.recoveryMin * 60, hr: z.recovery, round: r });
  }
  out.push({ name: 'Enfriamiento', kind: 'cooldown', sec: cfg.cooldownMin * 60, hr: z.recovery });
  return out;
}

type NewRec = Omit<Recommendation, 'id' | 'status' | 'createdAt'>;

/** Caída de potencia entre la ronda 1 y la última. */
export function powerDrop(log: CardioLog): number | null {
  const r = log.rounds?.filter((x) => x.avgPowerW != null && x.avgPowerW > 0) ?? [];
  if (r.length < 2) return null;
  const first = r[0].avgPowerW!;
  const last = r[r.length - 1].avgPowerW!;
  return (first - last) / first;
}

export function avgPower(log: CardioLog): number | null {
  if (log.avgPowerW) return log.avgPowerW;
  const r = log.rounds?.filter((x) => x.avgPowerW) ?? [];
  if (!r.length) return null;
  return r.reduce((a, b) => a + b.avgPowerW!, 0) / r.length;
}

const daysBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 86400000;

/** Reglas del cardio tras guardar una sesión. `all` incluye `log`, ordenado por fecha. */
export function evaluateCardio(log: CardioLog, all: CardioLog[], profile: Profile, today: string): NewRec[] {
  const out: NewRec[] = [];
  const max = hrMax(profile.age, profile.hrMaxMeasured);

  if (log.peakHr && log.peakHr > max) {
    out.push({
      ruleId: 'hrmax_update', target: { type: 'profile', field: 'hrMaxMeasured' }, from: max, to: log.peakHr,
      text: `FC pico de ${log.peakHr} lpm en el ${log.kind === 'vo2_4x4' ? '4×4' : 'cardio'}, mayor que la FCmáx actual (${max}). ¿Registrarla como FCmáx medida?`,
    });
  }

  if (log.kind === 'vo2_4x4') {
    const prev = all.filter((x) => x.kind === 'vo2_4x4' && x.id !== log.id && x.date <= log.date).slice(-1)[0];
    const d1 = powerDrop(log);
    const d0 = prev ? powerDrop(prev) : null;
    if (d1 != null && d0 != null) {
      if (d1 < 0.05 && d0 < 0.05) {
        const p = avgPower(log) ?? 0;
        const to = Math.round(p * 1.025);
        out.push({
          ruleId: 'vo2_progress', target: { type: 'profile', field: 'vo2TargetPowerW' }, from: profile.vo2TargetPowerW ?? Math.round(p), to,
          text: `La potencia cayó menos del 5 % entre la ronda 1 y la ${log.rounds!.length} en dos sesiones seguidas. Sube la carga un 2-3 % (≈ ${to} W).`,
        });
      } else if (d1 > 0.05 && d0 > 0.05) {
        out.push({
          ruleId: 'vo2_fatigue', target: { type: 'info' },
          text: `La potencia cae más del 5 % en dos sesiones seguidas (${fmtNum(d0 * 100, 1)} % y ${fmtNum(d1 * 100, 1)} %). Baja el volumen de pierna esta semana y revisa el sueño y la FC en reposo.`,
        });
      }
    }
  }

  if (log.kind === 'zone2') {
    if (log.firstHalfHr && log.secondHalfHr) {
      const d = hrDrift(log.firstHalfHr, log.secondHalfHr);
      out.push({
        ruleId: 'z2_drift', target: { type: 'info' },
        text: d < 0.05
          ? `Deriva de FC del ${fmtNum(d * 100, 1)} %: sesión bien dosificada.`
          : `Deriva de FC del ${fmtNum(d * 100, 1)} % (más del 5 %): baja un poco la intensidad la próxima vez.`,
      });
    }
    const z = profile.cardio.zone2;
    const firstZ2 = all.find((x) => x.kind === 'zone2');
    const since = profile.z2LastIncrease ?? firstZ2?.date ?? log.date;
    if (profile.z2TargetMin < z.maxMin && daysBetween(since, today) >= z.addMinEveryWeeks * 7) {
      const to = Math.min(z.maxMin, profile.z2TargetMin + 5);
      out.push({
        ruleId: 'z2_extend', target: { type: 'profile', field: 'z2TargetMin' }, from: profile.z2TargetMin, to,
        text: `Han pasado ${z.addMinEveryWeeks} semanas desde el último aumento: zona 2 de ${profile.z2TargetMin} a ${to} min.`,
      });
    }
  }
  return out;
}

export function cooperReminder(cooper: CooperTest[], today: string): NewRec | null {
  const last = [...cooper].sort((a, b) => a.date.localeCompare(b.date)).slice(-1)[0];
  if (last && daysBetween(last.date, today) < 56) return null;
  return {
    ruleId: 'cooper_reminder', target: { type: 'info' },
    text: last
      ? `Han pasado ${Math.floor(daysBetween(last.date, today) / 7)} semanas desde el último test de Cooper: hazlo en la próxima semana de descarga.`
      : 'Aún no hay test de Cooper registrado: hazlo en la próxima semana de descarga.',
  };
}

/** CSV con columnas Fecha y Distancia. */
export function cooperToCsv(tests: CooperTest[]): string {
  return ['Fecha,Distancia', ...tests.map((t) => `${t.date},${t.distanceM}`)].join('\n');
}

export function cooperFromCsv(csv: string): { date: string; distanceM: number }[] {
  const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: { date: string; distanceM: number }[] = [];
  for (const line of lines) {
    const [a, b] = line.split(/[;,\t]/).map((x) => x.trim().replace(/^"|"$/g, ''));
    if (!a || !b || /fecha/i.test(a)) continue;
    const dist = Number(b.replace(',', '.'));
    const date = normalizeDate(a);
    if (!date || !Number.isFinite(dist)) continue;
    out.push({ date, distanceM: dist });
  }
  return out;
}

function normalizeDate(s: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}
