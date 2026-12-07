import { normalizeMethod } from '../engine/method';
import type { Exercise, Method } from '../engine/types';
import { LibrarySchema } from '../schema';
import dup from './dup_peak.json';
import gzcl from './gzcl.json';
import five31 from './five31_bbb.json';
import pb from './powerbuilding.json';
import o531 from './original_five31_bbb.json';
import ojt2 from './original_gzcl_jt2.json';
import library from './library.json';

export const RAW_METHODS = [dup, gzcl, five31, pb, o531, ojt2] as const;

/** Métodos de fábrica normalizados (inmutables). */
export const FACTORY_METHODS: Method[] = RAW_METHODS.map((m) => normalizeMethod(m));

export const factoryMethod = (id: string): Method | undefined => {
  const m = FACTORY_METHODS.find((x) => x.id === id);
  return m ? structuredClone(m) : undefined;
};

export const FACTORY_LIBRARY: Exercise[] = LibrarySchema.parse(library) as Exercise[];
