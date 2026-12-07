import { describe, expect, it } from 'vitest';
import { FACTORY_LIBRARY, FACTORY_METHODS, RAW_METHODS } from '../../src/methods';
import { validateMethod } from '../../src/schema';
import { buildDayPlan } from '../../src/engine/load';
import { totalWeeks } from '../../src/engine/method';
import { calcLoad } from '../../src/engine/math';
import { ctx } from './helpers';

const ids = new Set(FACTORY_LIBRARY.map((e) => e.id));

describe('Métodos de fábrica', () => {
  it.each(FACTORY_METHODS.map((m) => [m.id, m] as const))('%s valida con zod y apunta a ejercicios existentes', (_id, m) => {
    expect(validateMethod(m, ids)).toEqual([]);
  });

  it('los cuatro adaptados son "adapted" y los dos originales "original" con adaptedTo', () => {
    const byId = Object.fromEntries(FACTORY_METHODS.map((m) => [m.id, m]));
    for (const id of ['dup_peak', 'gzcl', 'five31_bbb', 'powerbuilding']) expect(byId[id].variant).toBe('adapted');
    expect(byId.original_five31_bbb).toMatchObject({ variant: 'original', adaptedTo: 'five31_bbb' });
    expect(byId.original_gzcl_jt2).toMatchObject({ variant: 'original', adaptedTo: 'gzcl' });
  });

  it('la normalización no modifica el JSON original', () => {
    const raw = RAW_METHODS.find((m) => m.id === 'original_gzcl_jt2') as any;
    expect(raw.weeks[0].t1).toBeDefined();
    expect(raw.days[0].slots[1]).toBe('tier:t2a:deficit_deadlift');
  });

  it('semana de test se inserta al final del ciclo según everyCycles', () => {
    const dup = FACTORY_METHODS.find((m) => m.id === 'dup_peak')!;
    const g = FACTORY_METHODS.find((m) => m.id === 'gzcl')!;
    expect(totalWeeks(dup, 1)).toBe(6);
    expect(totalWeeks(g, 1)).toBe(5);
    expect(totalWeeks(g, 3)).toBe(6);
  });
});

describe('Semana 1 de cada método', () => {
  it('DUP: sentadilla 4×5 a 102,5 kg', () => {
    const plan = buildDayPlan(ctx('dup_peak', 1, 'mon'));
    expect(plan[0].name).toBe('Sentadilla trasera');
    expect(plan[0].sets).toHaveLength(4);
    expect(plan[0].sets.every((s) => s.kg === 102.5 && s.reps === 5)).toBe(true);
  });

  it('DUP: rumano sobre el TM de la variante (135 × 0,80 × 0,763)', () => {
    const plan = buildDayPlan(ctx('dup_peak', 1, 'mon'));
    expect(plan[1].sets[0].kg).toBe(calcLoad(135, 0.763, 0.8));
  });

  it('5/3/1 adaptado: sentadilla 77,5 / 87,5 / 100 y BBB rumano al 50 % del TM de peso muerto', () => {
    const plan = buildDayPlan(ctx('five31_bbb', 1, 'mon'));
    expect(plan[0].sets.map((s) => s.kg)).toEqual([77.5, 87.5, 100]);
    expect(plan[0].sets[2].amrap).toBe(true);
    expect(plan[1].sets).toHaveLength(3);
    expect(plan[1].sets[0].kg).toBe(67.5);
  });

  it('5/3/1 adaptado: semana 4 omite los suplementarios', () => {
    const plan = buildDayPlan(ctx('five31_bbb', 4, 'mon'));
    expect(plan.some((s) => s.slot.type === 'supp')).toBe(false);
  });

  it('GZCL: T2 de los cuatro días', () => {
    const t2 = (day: 'mon' | 'tue' | 'thu' | 'fri') => buildDayPlan(ctx('gzcl', 1, day))[1].sets[0].kg;
    expect([t2('mon'), t2('tue'), t2('thu'), t2('fri')]).toEqual([87.5, 55, 75, 72.5]);
  });

  it('Powerbuilding: top 1×6 a 0,89 con RIR 2 y back-off 3×6 a 0,80', () => {
    const plan = buildDayPlan(ctx('powerbuilding', 1, 'mon'));
    expect(plan[0].sets[0]).toMatchObject({ kg: calcLoad(117.5, 0.89), rir: 2, kind: 'main' });
    expect(plan[0].sets.slice(1).map((s) => s.kind)).toEqual(['backoff', 'backoff', 'backoff']);
    expect(plan[0].sets[1].kg).toBe(calcLoad(117.5, 0.8));
  });

  it('Powerbuilding: semana 5 reduce a la mitad los accesorios', () => {
    const plan = buildDayPlan(ctx('powerbuilding', 5, 'mon'));
    const hack = plan.find((s) => s.exerciseId === 'hack_squat')!;
    expect(hack.sets).toHaveLength(2);
  });

  it('cada carga muestra su fórmula', () => {
    const plan = buildDayPlan(ctx('gzcl', 1, 'mon'));
    expect(plan[0].sets[0].formula).toContain('TM 117,5 × 0,94');
    expect(plan[1].sets[0].formula).toContain('f 0,8');
  });

  it('regla de descarga: el 4×4 del sábado pasa a zona 2 en la descarga', () => {
    const c = ctx('dup_peak', 5, 'sat', {
      cardio: { vo2_4x4: {} as any, zone2: {} as any, deloadRule: { enabled: true, day: 'sat', replaceWith: 'cardio:zone2' } },
    });
    expect(buildDayPlan(c)[0].cardio).toBe('zone2');
    const c2 = ctx('dup_peak', 4, 'sat', { cardio: c.cardio });
    expect(buildDayPlan(c2)[0].cardio).toBe('vo2_4x4');
  });
});

describe('Métodos originales', () => {
  const lift = (w: number, day: 'mon' | 'tue' | 'thu' | 'fri') => buildDayPlan(ctx('original_five31_bbb', w, day));

  it('5/3/1 original, semana 1', () => {
    expect(lift(1, 'mon')[0].sets.map((s) => s.kg)).toEqual([77.5, 87.5, 100]);
    expect(lift(1, 'tue')[0].sets.map((s) => s.kg)).toEqual([70, 80, 92.5]);
    expect(lift(1, 'thu')[0].sets.map((s) => s.kg)).toEqual([87.5, 102.5, 115]);
    expect(lift(1, 'fri')[0].sets.map((s) => s.kg)).toEqual([45, 50, 57.5]);
  });

  it('5/3/1 original, semana 3, sentadilla', () => {
    expect(lift(3, 'mon')[0].sets.map((s) => s.kg)).toEqual([87.5, 100, 112.5]);
  });

  it('BBB al 50 %, semana 1', () => {
    expect((['mon', 'tue', 'thu', 'fri'] as const).map((d) => lift(1, d)[1].sets[0].kg)).toEqual([60, 55, 67.5, 35]);
    expect(lift(1, 'mon')[1].sets).toHaveLength(5);
  });

  it('el original mantiene un BBB de 3×10 en la descarga', () => {
    const supp = lift(4, 'mon')[1];
    expect(supp.sets).toHaveLength(3);
    expect(supp.sets[0].reps).toBe(10);
  });

  it('GZCL original: T1 con serie al RM y series of1st que piden el peso de la primera', () => {
    const plan = buildDayPlan(ctx('original_gzcl_jt2', 7, 'mon'));
    expect(plan[0].sets[0].rm).toBe(true);
    expect(plan[0].sets[1].kg).toBeNull();
    expect(plan[0].sets[1].error).toMatch(/primera serie/);
    const withRm = buildDayPlan(ctx('original_gzcl_jt2', 7, 'mon', { rmWeights: { 'mon:0': 100 } }));
    expect(withRm[0].sets[1].kg).toBe(85);
  });

  it('GZCL original: semanas con huecos se marcan como incompletas', () => {
    const plan = buildDayPlan(ctx('original_gzcl_jt2', 11, 'mon'));
    const t2a = plan.find((s) => s.slot.type === 'tier' && s.slot.key === 't2a')!;
    expect(t2a.gap).toBe(true);
    expect(t2a.notes[0]).toMatch(/no publica/);
  });
});

describe('Biblioteca', () => {
  it('los doce ejercicios nuevos existen con su rol', () => {
    const roles: Record<string, string> = {
      deficit_deadlift: 'V', close_grip_bench: 'V', shoulder_press: 'V', push_press: 'V', incline_row: 'TH', one_arm_row: 'TH',
      lat_pulldown: 'TV', leg_extension: 'C', shrug: 'A', pec_deck: 'A', curl_ez: 'A', curl_incline: 'A',
    };
    const byId = Object.fromEntries(FACTORY_LIBRARY.map((e) => [e.id, e]));
    for (const [id, role] of Object.entries(roles)) expect(byId[id]?.role).toBe(role);
  });

  it('cada ejercicio no principal tiene al menos dos altIds válidos del mismo rol', () => {
    const byId = Object.fromEntries(FACTORY_LIBRARY.map((e) => [e.id, e]));
    for (const e of FACTORY_LIBRARY) {
      if (e.role === 'P') continue;
      expect(e.altIds.length, e.id).toBeGreaterThanOrEqual(2);
      for (const a of e.altIds) {
        expect(byId[a], `${e.id} -> ${a}`).toBeDefined();
        expect(byId[a].role, `${e.id} -> ${a}`).toBe(e.role);
        expect(a).not.toBe(e.id);
      }
    }
  });
});
