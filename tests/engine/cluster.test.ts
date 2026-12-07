import { describe, expect, it } from 'vitest';
import { parseSet, toCluster, toClusterStr } from '../../src/engine/parse';
import { buildDayPlan } from '../../src/engine/load';
import { ctx } from './helpers';

describe('Cluster sets', () => {
  it.each([
    ['3x3@1.00', '3x(1+1+1)@1.00c25'],
    ['4x5@0.87', '4x(3+2)@0.87c25'],
    ['3x8@0.50', '3x(4+4)@0.50c25'],
    ['1x5+@0.85', '1x5+@0.85'],
    ['1x1@0.95', '1x1@0.95'],
    ['2x2@0.90', '2x2@0.90'],
  ])('toCluster(%s) = %s', (inp, out) => {
    expect(toClusterStr(inp)).toBe(out);
  });

  it('divisiones estándar', () => {
    const split = (r: number) => toCluster(`1x${r}@0.8`).clusters;
    expect(split(4)).toEqual([2, 2]);
    expect(split(6)).toEqual([3, 3]);
    expect(split(10)).toEqual([5, 5]);
  });

  it('parseSet("4x(2+3)@0.87c25")', () => {
    expect(parseSet('4x(2+3)@0.87c25')).toMatchObject({ count: 4, clusters: [2, 3], reps: 5, intraRestSec: 25 });
  });

  it('parseSet("3x(1+1+1)@1.00c20")', () => {
    expect(parseSet('3x(1+1+1)@1.00c20')).toMatchObject({ count: 3, reps: 3, clusters: [1, 1, 1], intraRestSec: 20 });
  });

  it('rechaza una suma de bloques distinta de las repeticiones', () => {
    expect(() => parseSet('3x4(1+1+1)@1.00c20')).toThrow(/no suman/);
    expect(parseSet('3x3(1+1+1)@1.00c20').reps).toBe(3);
  });

  it('test y accesorios no se convierten', () => {
    expect(toCluster('3x5@0.8', { isTest: true }).clusters).toBeNull();
    expect(toCluster('3x10@0.5', { isAcc: true }).clusters).toBeNull();
  });

  it('activar el cluster no cambia la carga ni las repeticiones totales', () => {
    const off = buildDayPlan(ctx('dup_peak', 1, 'mon'));
    const c = ctx('dup_peak', 1, 'mon');
    c.program = { ...c.program, clusterSlots: { 'mon:0': true } };
    const on = buildDayPlan(c);
    const a = off[0].sets, b = on[0].sets;
    expect(b.map((s) => s.kg)).toEqual(a.map((s) => s.kg));
    expect(b.map((s) => s.reps)).toEqual(a.map((s) => s.reps));
    expect(b[0].clusters).toEqual([3, 2]);
  });

  it('las AMRAP nunca se convierten aunque el slot esté activo', () => {
    const c = ctx('five31_bbb', 1, 'mon');
    c.program = { ...c.program, clusterSlots: { 'mon:0': true } };
    const plan = buildDayPlan(c);
    const amrap = plan[0].sets.find((s) => s.amrap)!;
    expect(amrap.clusters).toBeNull();
  });
});
