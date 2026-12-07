import { describe, expect, it } from 'vitest';
import { calcLoad, computeTM, cooperVo2, e1rm, hrMax, hrZone, roundTo } from '../../src/engine/math';
import { calcSetLoad } from '../../src/engine/load';
import { parseSet } from '../../src/engine/parse';

describe('Vectores de prueba del motor', () => {
  it('TM de partida con RM 130, 120, 150 y 75', () => {
    expect([130, 120, 150, 75].map((rm) => computeTM(rm))).toEqual([117.5, 107.5, 135, 67.5]);
  });

  it('DUP, semana 1, sentadilla: TM 117,5 × 0,87 = 102,5', () => {
    expect(calcLoad(117.5, 0.87)).toBe(102.5);
  });

  it('5/3/1 semana 1 sentadilla', () => {
    expect([0.65, 0.75, 0.85].map((p) => calcLoad(117.5, p))).toEqual([77.5, 87.5, 100]);
  });

  it('5/3/1 semana 2 sentadilla', () => {
    expect([0.7, 0.8, 0.9].map((p) => calcLoad(117.5, p))).toEqual([82.5, 95, 105]);
  });

  it('5/3/1 semana 3 banca', () => {
    expect([0.75, 0.85, 0.95].map((p) => calcLoad(107.5, p))).toEqual([80, 92.5, 102.5]);
  });

  it('GZCL semana 1, T2 al 0,80: rumano, press militar, frontal e inclinado', () => {
    expect([
      calcLoad(135, 0.8, 0.8),
      calcLoad(67.5, 0.8, 1),
      calcLoad(117.5, 0.8, 0.8),
      calcLoad(107.5, 0.8, 0.85),
    ]).toEqual([87.5, 55, 75, 72.5]);
  });

  it('Redondeo en la mitad: roundTo(71,25; 2,5) = 72,5', () => {
    expect(roundTo(71.25, 2.5)).toBe(72.5);
  });

  it('FCmáx y zonas con 25 años', () => {
    const max = hrMax(25);
    expect(max).toBe(191);
    expect(hrZone(max, 0.6, 0.7)).toEqual([115, 134]);
    expect(hrZone(max, 0.9, 0.95)).toEqual([172, 181]);
  });

  it('FCmáx medida reemplaza a Tanaka', () => {
    expect(hrMax(25, 198)).toBe(198);
  });

  it('Cooper 2600 m = 46,84', () => {
    expect(cooperVo2(2600)).toBeCloseTo(46.84, 2);
  });

  it('RM estimado e1rm(100; 5) = 116,67', () => {
    expect(e1rm(100, 5)).toBeCloseTo(116.67, 2);
  });
});

describe('parseSet', () => {
  it('serie básica', () => {
    expect(parseSet('4x5@0.87')).toMatchObject({ count: 4, reps: 5, amrap: false, pct: 0.87, base: 'tm', rm: false, clusters: null });
  });
  it('AMRAP', () => {
    expect(parseSet('1x3+@1.00')).toMatchObject({ count: 1, reps: 3, amrap: true, pct: 1 });
  });
  it('RIR', () => {
    expect(parseSet('1x6@0.89rir2')).toMatchObject({ count: 1, reps: 6, pct: 0.89, rir: 2 });
  });
  it('serie al RM', () => {
    expect(parseSet('1x10rm@0.75')).toMatchObject({ count: 1, reps: 10, rm: true, pct: 0.75, base: 'tm' });
  });
  it('3x10+@same', () => {
    expect(parseSet('3x10+@same')).toMatchObject({ count: 3, reps: 10, amrap: true, base: 'same' });
  });
  it('4x3@0.85of1st con rmWeight 100 = 85 kg', () => {
    const p = parseSet('4x3@0.85of1st');
    expect(p.base).toBe('first');
    expect(calcSetLoad(p, { tm: 117.5, rmWeight: 100 })).toBe(85);
  });
  it('of1st sin rmWeight lanza un error claro', () => {
    expect(() => calcSetLoad(parseSet('4x3@0.85of1st'), { tm: 117.5 })).toThrow(/primera serie/);
  });
  it('rechaza formatos inválidos', () => {
    expect(() => parseSet('4x@0.8')).toThrow();
    expect(() => parseSet('abc')).toThrow();
  });
});
