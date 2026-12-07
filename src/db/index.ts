import Dexie, { type Table } from 'dexie';
import type {
  CardioLog, CooperTest, Exercise, LiftState, Profile, ProgramInstance, Recommendation, RotationEvent, SessionLog,
} from '../engine/types';

export const SCHEMA_VERSION = 1;

export interface KV { key: string; value: unknown }

export class AppDB extends Dexie {
  kv!: Table<KV, string>;
  lifts!: Table<LiftState, string>;
  exercises!: Table<Exercise, string>;
  programs!: Table<ProgramInstance, string>;
  sessions!: Table<SessionLog, string>;
  cardio!: Table<CardioLog, string>;
  cooper!: Table<CooperTest, string>;
  recommendations!: Table<Recommendation, string>;
  rotations!: Table<RotationEvent, string>;

  constructor(name = 'fuerza-vo2max') {
    super(name);
    this.version(1).stores({
      kv: '&key',
      lifts: '&id',
      exercises: '&id, role',
      programs: '&id, status',
      sessions: '&id, programId, date, [programId+cycle+week]',
      cardio: '&id, date, kind',
      cooper: '&id, date',
      recommendations: '&id, status, programId',
      rotations: '&id, date',
    });
  }

  async getProfile(): Promise<Profile | undefined> {
    return (await this.kv.get('profile'))?.value as Profile | undefined;
  }

  async putProfile(p: Profile) {
    await this.kv.put({ key: 'profile', value: p });
    await this.kv.put({ key: 'schemaVersion', value: SCHEMA_VERSION });
  }
}

export const uid = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

/** Fecha local en formato ISO (YYYY-MM-DD). */
export const todayISO = (d = new Date()) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};
