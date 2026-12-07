import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { AppDB } from '../../src/db';
import { exportBackup, importBackup, parseBackup } from '../../src/db/backup';
import { DEFAULT_RM, seed } from '../../src/db/seed';

describe('Respaldo', () => {
  it('exportar e importar devuelve un estado idéntico (ida y vuelta)', async () => {
    const a = new AppDB('test-a');
    await seed(a, { rm: DEFAULT_RM, bodyWeightKg: 73, age: 25, methodId: 'dup_peak' });
    const prog = (await a.programs.toArray())[0];
    await a.sessions.put({
      id: 's1', programId: prog.id, date: '2026-01-05', cycle: 1, week: 1, day: 'mon',
      sets: [{ exerciseId: 'squat', setIndex: 0, kind: 'main', plannedKg: 102.5, actualKg: 102.5, reps: 5, rir: 2, note: 'bien' }],
    });
    await a.cardio.put({ id: 'c1', date: '2026-01-07', kind: 'vo2_4x4', rounds: [{ avgHr: 175, avgPowerW: 210 }] });
    await a.cooper.put({ id: 'k1', date: '2026-01-10', distanceM: 2600, vo2max: 46.84 });

    const first = await exportBackup(a);
    const json = JSON.stringify(first);

    const b = new AppDB('test-b');
    await importBackup(b, parseBackup(json), 'replace');
    const second = await exportBackup(b);

    const strip = (x: any) => ({ ...x, exportedAt: '' });
    expect(strip(second)).toEqual(strip(first));
    const tm = Object.fromEntries(first.lifts.map((l) => [l.id, l.tmKg]));
    expect(tm).toEqual({ squat: 117.5, bench: 107.5, deadlift: 135, press: 67.5 });
  });

  it('rechaza un respaldo inválido', () => {
    expect(() => parseBackup('{"schemaVersion":1}')).toThrow(/no es válido/);
    expect(() => parseBackup({ schemaVersion: 99 })).toThrow(/más nueva/);
  });
});
