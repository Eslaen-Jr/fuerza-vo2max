import { BackupSchema, type BackupData } from '../schema';
import { SCHEMA_VERSION, type AppDB } from './index';

export async function exportBackup(db: AppDB): Promise<BackupData> {
  const profile = await db.getProfile();
  if (!profile) throw new Error('No hay perfil que exportar.');
  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    profile: profile as BackupData['profile'],
    lifts: await db.lifts.toArray(),
    exercises: (await db.exercises.toArray()) as BackupData['exercises'],
    programs: await db.programs.toArray(),
    sessions: (await db.sessions.toArray()) as BackupData['sessions'],
    cardio: await db.cardio.toArray(),
    cooper: await db.cooper.toArray(),
    recommendations: await db.recommendations.toArray(),
    rotations: await db.rotations.toArray(),
  };
}

/** Migraciones por schemaVersion. Hoy solo existe la versión 1. */
export function migrate(raw: any): any {
  const data = { ...raw };
  if (data.schemaVersion == null) data.schemaVersion = 1;
  if (data.schemaVersion > SCHEMA_VERSION) {
    throw new Error(`El respaldo es de una versión más nueva de la app (${data.schemaVersion}).`);
  }
  // v1 -> v2 iría aquí.
  return data;
}

export function parseBackup(json: string | unknown): BackupData {
  const raw = typeof json === 'string' ? JSON.parse(json) : json;
  const res = BackupSchema.safeParse(migrate(raw));
  if (!res.success) {
    const first = res.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`El respaldo no es válido: ${first}`);
  }
  return res.data;
}

/** Importa un respaldo validado. `replace` borra todo antes; `merge` añade o actualiza por id. */
export async function importBackup(db: AppDB, data: BackupData, mode: 'replace' | 'merge' = 'replace') {
  const tables = [db.kv, db.lifts, db.exercises, db.programs, db.sessions, db.cardio, db.cooper, db.recommendations, db.rotations];
  await db.transaction('rw', tables, async () => {
    if (mode === 'replace') await Promise.all(tables.map((t) => t.clear()));
    await db.putProfile(data.profile as any);
    await db.lifts.bulkPut(data.lifts);
    await db.exercises.bulkPut(data.exercises as any);
    await db.programs.bulkPut(data.programs as any);
    await db.sessions.bulkPut(data.sessions as any);
    await db.cardio.bulkPut(data.cardio);
    await db.cooper.bulkPut(data.cooper);
    await db.recommendations.bulkPut(data.recommendations as any);
    await db.rotations.bulkPut(data.rotations as any);
    if (mode === 'merge') {
      // Solo un programa puede quedar activo: el más reciente.
      const active = (await db.programs.toArray()).filter((p) => p.status === 'active').sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      for (const p of active.slice(1)) await db.programs.put({ ...p, status: 'archived' });
    }
  });
}
