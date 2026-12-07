import { create } from 'zustand';
import { AppDB, todayISO, uid } from '../db';
import { exportBackup, importBackup, parseBackup } from '../db/backup';
import { seed, type FirstRunInput } from '../db/seed';
import { makeProgram } from '../db/seed';
import { cooperReminder, cooperFromCsv, evaluateCardio } from '../engine/cardio';
import { computeTM, cooperVo2, roundTo } from '../engine/math';
import { getWeek, isDeloadWeek, totalWeeks, weekKey } from '../engine/method';
import { parseSlot, withSlotExercise } from '../engine/parse';
import { evaluateRules, testToRm, type NewRec, type RuleContext, type RuleEvent } from '../engine/rules';
import { applyRecommendation } from '../engine/rules/apply';
import {
  DAYS, LIFTS,
  type CardioLog, type CooperTest, type DayKey, type Exercise, type LiftId, type LiftState, type Method, type Profile,
  type ProgramInstance, type Recommendation, type RotationEvent, type SessionLog, type SetLog, type WeekOverride,
} from '../engine/types';
import { factoryMethod, FACTORY_METHODS } from '../methods';
import { validateMethod } from '../schema';

export const db = new AppDB();

export interface AppState {
  loaded: boolean;
  error?: string;
  profile: Profile | null;
  lifts: Record<LiftId, LiftState>;
  exercises: Record<string, Exercise>;
  programs: ProgramInstance[];
  sessions: SessionLog[];
  cardio: CardioLog[];
  cooper: CooperTest[];
  recs: Recommendation[];
  rotations: RotationEvent[];
  customMethods: Method[];
  view: { week: number; day: DayKey };
  toast?: { text: string; id: number };

  init(): Promise<void>;
  firstRun(input: FirstRunInput): Promise<void>;
  notify(text: string): void;

  updateProfile(patch: Partial<Profile>): Promise<void>;
  setRm(lift: LiftId, rm: number): Promise<void>;
  setTm(lift: LiftId, tm: number | null): Promise<void>;
  setBodyWeight(kg: number): Promise<void>;
  saveExercise(ex: Exercise): Promise<void>;
  deleteExercise(id: string): Promise<void>;

  setView(v: Partial<AppState['view']>): void;
  logSet(day: DayKey, set: SetLog): Promise<void>;
  removeSet(day: DayKey, slotKey: string, setIndex: number): Promise<void>;
  setSessionMeta(day: DayKey, patch: Partial<Pick<SessionLog, 'tight' | 'sessionNote'>>): Promise<void>;
  closeSession(day: DayKey): Promise<number>;
  closeWeek(): Promise<{ recs: number; newCycle: boolean }>;
  setProgramWeek(week: number): Promise<void>;

  decideRec(id: string, decision: 'apply' | 'ignore', value?: number): Promise<void>;
  submitTestResults(results: { lift: LiftId; kg: number; reps: number; rir: number }[]): Promise<number>;

  saveCardio(log: CardioLog): Promise<number>;
  deleteCardio(id: string): Promise<void>;
  addCooper(date: string, distanceM: number): Promise<void>;
  deleteCooper(id: string): Promise<void>;
  importCooperCsv(csv: string): Promise<number>;

  changeMethod(method: Method, startWeek: number, introTest: boolean, keepCardio?: boolean): Promise<void>;
  editMethod(method: Method, description: string): Promise<string[]>;
  undoEdit(): Promise<void>;
  restoreFactory(): Promise<void>;
  duplicateMethod(method: Method, name: string, useNow: boolean): Promise<Method>;
  deleteCustomMethod(id: string): Promise<void>;
  substitute(slotKey: string, toId: string, scope: 'today' | 'cycle' | 'forever', day: DayKey, reason?: RotationEvent['reason']): Promise<void>;
  markPain(exerciseId: string): Promise<void>;
  toggleCluster(slotKey: string): Promise<void>;
  updateWeekOverride(fn: (o: WeekOverride) => WeekOverride): Promise<void>;
  setBbbPct(pct: number): Promise<void>;

  exportJSON(): Promise<string>;
  importJSON(text: string, mode: 'replace' | 'merge'): Promise<void>;
  resetAll(): Promise<void>;
}

const emptyLifts = {} as Record<LiftId, LiftState>;

export const activeProgram = (s: Pick<AppState, 'programs'>) => s.programs.find((p) => p.status === 'active');

export const findSession = (s: Pick<AppState, 'sessions'>, p: ProgramInstance | undefined, week: number, day: DayKey) =>
  p ? s.sessions.find((x) => x.programId === p.id && x.cycle === p.cycle && x.week === week && x.day === day) : undefined;

/** Último peso usado por ejercicio (por fecha). */
export function lastLoads(sessions: SessionLog[]): Record<string, number> {
  const out: Record<string, number> = {};
  const sorted = [...sessions].sort((a, b) => a.date.localeCompare(b.date));
  for (const s of sorted) for (const x of s.sets) if (x.actualKg > 0) out[x.exerciseId] = x.actualKg;
  return out;
}

function todayDay(): DayKey {
  const d = new Date().getDay(); // 0 = domingo
  return DAYS[(d + 6) % 7];
}

export const useApp = create<AppState>((set, get) => {
  /** Persiste una lista de recomendaciones nuevas, aplicando el modo automático. */
  async function addRecs(newRecs: NewRec[]) {
    const st = get();
    if (!newRecs.length || !st.profile) return 0;
    const mode = st.profile.applyMode;
    if (mode === 'off') return 0;
    const now = new Date().toISOString();
    let added = 0;
    const existing = [...st.recs];
    for (const r of newRecs) {
      // Evita duplicados: misma regla, mismo objetivo y mismo ciclo/semana, aún pendiente.
      // Los avisos informativos de una misma regla no se acumulan: se reemplaza el pendiente.
      const key = JSON.stringify([r.ruleId, r.target, r.cycle, r.week]);
      const dup = existing.find((e) => e.status === 'pending' && (
        JSON.stringify([e.ruleId, e.target, e.cycle, e.week]) === key || (r.target.type === 'info' && e.ruleId === r.ruleId)));
      const rec: Recommendation = { ...r, id: dup?.id ?? uid(), status: 'pending', createdAt: now };
      await db.recommendations.put(rec);
      if (dup) existing.splice(existing.indexOf(dup), 1, rec);
      else existing.push(rec);
      added++;
    }
    set({ recs: existing });
    if (mode === 'auto_factors') {
      for (const r of existing.filter((x) => x.status === 'pending' && x.target.type === 'exercise' && x.target.field === 'factor')) {
        await get().decideRec(r.id, 'apply');
      }
    }
    return added;
  }

  function ruleCtx(p: ProgramInstance, extra: Partial<RuleContext> = {}): RuleContext {
    const st = get();
    return {
      method: p.method, program: p, lifts: st.lifts, exercises: st.exercises,
      sessions: st.sessions.filter((s) => s.programId === p.id), tmPct: st.profile!.tmPct, roundingKg: st.profile!.roundingKg,
      cycle: p.cycle, week: get().view.week, existing: st.recs, ...extra,
    };
  }

  async function saveProgram(p: ProgramInstance) {
    await db.programs.put(p);
    set({ programs: get().programs.map((x) => (x.id === p.id ? p : x)) });
  }

  async function saveLifts(ls: LiftState[]) {
    await db.lifts.bulkPut(ls);
    const lifts = { ...get().lifts };
    ls.forEach((l) => (lifts[l.id] = l));
    set({ lifts });
  }

  async function saveExercises(es: Exercise[]) {
    await db.exercises.bulkPut(es);
    const exercises = { ...get().exercises };
    es.forEach((e) => (exercises[e.id] = e));
    set({ exercises });
  }

  async function upsertSession(day: DayKey, fn: (s: SessionLog) => SessionLog): Promise<SessionLog | undefined> {
    const st = get();
    const p = activeProgram(st);
    if (!p) return;
    const week = st.view.week;
    const cur = findSession(st, p, week, day) ?? {
      id: uid(), programId: p.id, date: todayISO(), cycle: p.cycle, week, day, sets: [],
    };
    const next = fn(structuredClone(cur));
    await db.sessions.put(next);
    const sessions = st.sessions.some((x) => x.id === next.id) ? st.sessions.map((x) => (x.id === next.id ? next : x)) : [...st.sessions, next];
    set({ sessions });
    return next;
  }

  async function runRules(event: RuleEvent, extra: Partial<RuleContext> = {}) {
    const p = activeProgram(get());
    if (!p) return 0;
    return addRecs(evaluateRules(ruleCtx(p, extra), event));
  }

  return {
    loaded: false,
    profile: null,
    lifts: emptyLifts,
    exercises: {},
    programs: [],
    sessions: [],
    cardio: [],
    cooper: [],
    recs: [],
    rotations: [],
    customMethods: [],
    view: { week: 1, day: todayDay() },

    async init() {
      try {
        const profile = (await db.getProfile()) ?? null;
        const lifts = Object.fromEntries((await db.lifts.toArray()).map((l) => [l.id, l])) as Record<LiftId, LiftState>;
        const exercises = Object.fromEntries((await db.exercises.toArray()).map((e) => [e.id, e]));
        const programs = await db.programs.toArray();
        const customMethods = ((await db.kv.get('customMethods'))?.value as Method[]) ?? [];
        const p = programs.find((x) => x.status === 'active');
        set({
          loaded: true, profile, lifts, exercises, programs, customMethods,
          sessions: await db.sessions.toArray(),
          cardio: (await db.cardio.toArray()).sort((a, b) => a.date.localeCompare(b.date)),
          cooper: (await db.cooper.toArray()).sort((a, b) => a.date.localeCompare(b.date)),
          recs: await db.recommendations.toArray(),
          rotations: await db.rotations.toArray(),
          view: { week: p?.week ?? 1, day: get().view.day },
        });
      } catch (e) {
        set({ loaded: true, error: (e as Error).message });
      }
    },

    async firstRun(input) {
      await seed(db, input);
      await get().init();
    },

    notify(text) {
      set({ toast: { text, id: Date.now() } });
    },

    async updateProfile(patch) {
      const prev = get().profile!;
      const profile = { ...prev, ...patch };
      await db.putProfile(profile);
      set({ profile });
      if (patch.roundingKg !== undefined && patch.roundingKg !== prev.roundingKg || patch.tmPct !== undefined && patch.tmPct !== prev.tmPct) {
        const date = todayISO();
        const ls = Object.values(get().lifts).filter((l) => !l.tmOverride).map((l) => {
          const tm = computeTM(l.rmKg, profile.tmPct, profile.roundingKg);
          return { ...l, tmKg: tm, history: [...l.history, { date, rmKg: l.rmKg, tmKg: tm, reason: 'Cambio de porcentaje del TM o de redondeo' }] };
        });
        await saveLifts(ls);
      }
    },

    async setRm(lift, rm) {
      const { profile, lifts } = get();
      const L = lifts[lift];
      const tm = L.tmOverride ? L.tmKg : computeTM(rm, profile!.tmPct, profile!.roundingKg);
      await saveLifts([{ ...L, rmKg: rm, tmKg: tm, history: [...L.history, { date: todayISO(), rmKg: rm, tmKg: tm, reason: 'RM editado a mano' }] }]);
    },

    async setTm(lift, tm) {
      const { profile, lifts } = get();
      const L = lifts[lift];
      const override = tm != null;
      const val = tm ?? computeTM(L.rmKg, profile!.tmPct, profile!.roundingKg);
      await saveLifts([{ ...L, tmKg: val, tmOverride: override, history: [...L.history, { date: todayISO(), rmKg: L.rmKg, tmKg: val, reason: override ? 'TM fijado a mano' : 'TM recalculado desde el RM' }] }]);
    },

    async setBodyWeight(kg) {
      await get().updateProfile({ bodyWeightKg: kg });
    },

    async saveExercise(ex) {
      await saveExercises([ex]);
    },

    async deleteExercise(id) {
      const ex = get().exercises[id];
      if (!ex?.custom) throw new Error('Solo se pueden borrar ejercicios propios.');
      await db.exercises.delete(id);
      const exercises = { ...get().exercises };
      delete exercises[id];
      set({ exercises });
    },

    setView(v) {
      set({ view: { ...get().view, ...v } });
    },

    async logSet(day, s) {
      const sess = await upsertSession(day, (x) => {
        const i = x.sets.findIndex((y) => y.slotKey === s.slotKey && y.setIndex === s.setIndex && y.exerciseId === s.exerciseId);
        if (i >= 0) x.sets[i] = s;
        else x.sets.push(s);
        return x;
      });
      if (sess) await runRules('set_logged', { session: sess, set: s });
    },

    async removeSet(day, slotKey, setIndex) {
      await upsertSession(day, (x) => ({ ...x, sets: x.sets.filter((y) => !(y.slotKey === slotKey && y.setIndex === setIndex)) }));
    },

    async setSessionMeta(day, patch) {
      await upsertSession(day, (x) => {
        const next = { ...x, ...patch };
        if ('tight' in patch) {
          const note = patch.tight === 'load' ? 'Hoy voy justo: cargas −5 %.' : patch.tight === 'sets' ? 'Hoy voy justo: una serie menos por ejercicio.' : '';
          const base = (x.sessionNote ?? '').replace(/Hoy voy justo:[^.]*\.\s*/g, '').trim();
          next.sessionNote = [note, base].filter(Boolean).join(' ');
        }
        return next;
      });
    },

    async closeSession(day) {
      const sess = await upsertSession(day, (x) => ({ ...x, closed: true }));
      if (!sess) return 0;
      return runRules('session_close', { session: sess });
    },

    async closeWeek() {
      const st = get();
      const p = activeProgram(st);
      if (!p) return { recs: 0, newCycle: false };
      const week = p.week;
      let n = await runRules('week_close', { week });
      const total = totalWeeks(p.method, p.cycle);
      // Recordatorio de Cooper si la semana siguiente es de descarga.
      const nextWeek = week + 1;
      if (week < total && isDeloadWeek(p.method, p.cycle, nextWeek, p.weekOverrides[weekKey(p.cycle, nextWeek)])) {
        const r = cooperReminder(get().cooper, todayISO());
        if (r) n += await addRecs([{ ...r, programId: p.id, cycle: p.cycle, week }]);
      }
      if (week === 0) {
        await saveProgram({ ...activeProgram(get())!, week: 1 });
        set({ view: { ...get().view, week: 1 } });
        return { recs: n, newCycle: false };
      }
      if (week < total) {
        await saveProgram({ ...activeProgram(get())!, week: nextWeek });
        set({ view: { ...get().view, week: nextWeek } });
        return { recs: n, newCycle: false };
      }
      // Cierre de ciclo
      n += await runRules('cycle_close', { week });
      // Aplica las bajadas programadas
      const date = todayISO();
      for (const r of get().recs.filter((x) => x.status === 'scheduled' && x.programId === p.id && x.cycle === p.cycle)) {
        const cur = get();
        const res = applyRecommendation({ lifts: cur.lifts, exercises: cur.exercises, program: activeProgram(cur), profile: cur.profile! }, r, date);
        if (res.lifts) await saveLifts(res.lifts);
        if (res.exercises) await saveExercises(res.exercises);
        const upd = { ...r, status: 'applied' as const, decidedAt: new Date().toISOString() };
        await db.recommendations.put(upd);
        set({ recs: get().recs.map((x) => (x.id === r.id ? upd : x)) });
      }
      const cur = activeProgram(get())!;
      await saveProgram({ ...cur, cycle: cur.cycle + 1, week: 1, holdTm: {} });
      set({ view: { ...get().view, week: 1 } });
      return { recs: n, newCycle: true };
    },

    async setProgramWeek(week) {
      const p = activeProgram(get());
      if (!p) return;
      await saveProgram({ ...p, week });
      set({ view: { ...get().view, week } });
    },

    async decideRec(id, decision, value) {
      const st = get();
      const r = st.recs.find((x) => x.id === id);
      if (!r) return;
      let status: Recommendation['status'] = decision === 'apply' ? 'applied' : 'ignored';
      if (decision === 'apply' && r.target.type !== 'info') {
        if (r.deferred) {
          status = 'scheduled';
        } else {
          const p = st.programs.find((x) => x.id === r.programId) ?? activeProgram(st);
          const res = applyRecommendation({ lifts: st.lifts, exercises: st.exercises, program: p, profile: st.profile! }, r, todayISO(), value);
          if (res.lifts) await saveLifts(res.lifts);
          if (res.exercises) await saveExercises(res.exercises);
          if (res.program) await saveProgram(res.program);
          if (res.profile) { await db.putProfile(res.profile); set({ profile: res.profile }); }
        }
      }
      const upd: Recommendation = { ...r, status, decidedAt: new Date().toISOString(), ...(value != null ? { to: value } : {}) };
      await db.recommendations.put(upd);
      set({ recs: get().recs.map((x) => (x.id === id ? upd : x)) });
    },

    async submitTestResults(results) {
      const p = activeProgram(get());
      if (!p) return 0;
      const sets: SetLog[] = results.filter((r) => r.kg > 0 && r.reps > 0).map((r, i) => ({
        exerciseId: r.lift, setIndex: i, kind: 'test', actualKg: r.kg, reps: r.reps, rir: r.rir,
      }));
      const recs = testToRm(ruleCtx(p), 'tm_from_test', sets);
      const prev = get().profile!.applyMode;
      if (prev === 'off') {
        // El asistente es una acción explícita: genera las propuestas aunque las automáticas estén desactivadas.
        await get().updateProfile({ applyMode: 'confirm' });
        const n = await addRecs(recs);
        await get().updateProfile({ applyMode: 'off' });
        return n;
      }
      return addRecs(recs);
    },

    async saveCardio(log) {
      await db.cardio.put(log);
      const cardio = [...get().cardio.filter((x) => x.id !== log.id), log].sort((a, b) => a.date.localeCompare(b.date));
      set({ cardio });
      const p = activeProgram(get());
      const recs = evaluateCardio(log, cardio, get().profile!, todayISO()).map((r) => ({ ...r, programId: p?.id, cycle: p?.cycle, week: p?.week }));
      return addRecs(recs);
    },

    async deleteCardio(id) {
      await db.cardio.delete(id);
      set({ cardio: get().cardio.filter((x) => x.id !== id) });
    },

    async addCooper(date, distanceM) {
      const t: CooperTest = { id: uid(), date, distanceM, vo2max: Math.round(cooperVo2(distanceM) * 100) / 100 };
      await db.cooper.put(t);
      set({ cooper: [...get().cooper, t].sort((a, b) => a.date.localeCompare(b.date)) });
    },

    async deleteCooper(id) {
      await db.cooper.delete(id);
      set({ cooper: get().cooper.filter((x) => x.id !== id) });
    },

    async importCooperCsv(csv) {
      const rows = cooperFromCsv(csv);
      const existing = new Set(get().cooper.map((c) => `${c.date}|${c.distanceM}`));
      let n = 0;
      for (const r of rows) {
        if (existing.has(`${r.date}|${r.distanceM}`)) continue;
        await get().addCooper(r.date, r.distanceM);
        n++;
      }
      return n;
    },

    async changeMethod(method, startWeek, introTest, keepCardio) {
      const st = get();
      const old = activeProgram(st);
      if (old) await saveProgram({ ...old, status: 'archived' });
      const p = makeProgram(method.variant === 'custom' ? method.basedOn ?? 'dup_peak' : method.id, startWeek);
      p.baseMethodId = method.variant === 'custom' ? method.basedOn ?? method.id : method.id;
      p.method = structuredClone(method);
      p.week = introTest ? 0 : startWeek;
      if (method.variant === 'original' && keepCardio && method.adaptedTo) {
        const adapted = factoryMethod(method.adaptedTo);
        if (adapted) {
          for (const d of adapted.days) {
            const cardio = d.slots.filter((s) => s.startsWith('cardio:'));
            if (!cardio.length) continue;
            const target = p.method.days.find((x) => x.day === d.day);
            if (target) target.slots.push(...cardio);
            else p.method.days.push({ day: d.day, slots: cardio });
          }
          p.method.days.sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day));
          p.keepCardio = true;
        }
      }
      await db.programs.put(p);
      set({ programs: [...get().programs, p], view: { ...get().view, week: p.week } });
    },

    async editMethod(method, description) {
      const p = activeProgram(get());
      if (!p) return ['No hay programa activo.'];
      if (p.method.variant === 'original') return ['Un método original es de solo lectura: duplícalo para editarlo.'];
      const errors = validateMethod(method, new Set(Object.keys(get().exercises)));
      if (errors.length) return errors;
      const edits = [...p.edits, { date: new Date().toISOString(), description, before: p.method }].slice(-50);
      await saveProgram({ ...p, method: structuredClone(method), edits });
      return [];
    },

    async undoEdit() {
      const p = activeProgram(get());
      if (!p || !p.edits.length) return;
      const last = p.edits[p.edits.length - 1];
      await saveProgram({ ...p, method: last.before, edits: p.edits.slice(0, -1) });
    },

    async restoreFactory() {
      const p = activeProgram(get());
      if (!p) return;
      const baseId = p.method.basedOn ?? p.baseMethodId;
      const f = factoryMethod(baseId);
      if (!f) return;
      const restored = p.method.variant === 'custom' ? { ...f, id: p.method.id, name: p.method.name, variant: 'custom' as const, basedOn: baseId } : f;
      const edits = [...p.edits, { date: new Date().toISOString(), description: 'Restaurar valores de fábrica', before: p.method }];
      await saveProgram({ ...p, method: restored, edits });
    },

    async duplicateMethod(method, name, useNow) {
      const copy: Method = { ...structuredClone(method), id: `custom_${uid().slice(0, 8)}`, name, variant: 'custom', basedOn: method.basedOn ?? (method.variant === 'custom' ? undefined : method.id) };
      const customMethods = [...get().customMethods, copy];
      await db.kv.put({ key: 'customMethods', value: customMethods });
      set({ customMethods });
      if (useNow) {
        const p = activeProgram(get());
        if (p) {
          const edits = [...p.edits, { date: new Date().toISOString(), description: `Duplicado como "${name}"`, before: p.method }];
          await saveProgram({ ...p, method: structuredClone(copy), edits });
        }
      }
      return copy;
    },

    async deleteCustomMethod(id) {
      const customMethods = get().customMethods.filter((m) => m.id !== id);
      await db.kv.put({ key: 'customMethods', value: customMethods });
      set({ customMethods });
    },

    async substitute(slotKey, toId, scope, day, reason) {
      const st = get();
      const p = activeProgram(st);
      if (!p) return;
      const [srcDay, idxS] = slotKey.split(':');
      const idx = Number(idxS);
      const rawSlot = p.method.days.find((d) => d.day === srcDay)?.slots[idx];
      if (!rawSlot) return;
      const sl = parseSlot(rawSlot);
      if (sl.type === 'main' || sl.type === 'cardio') return;
      const fromId = (p.subs[`${p.cycle}-${st.view.week}-${day}`]?.[slotKey]) ?? p.subs[`c${p.cycle}`]?.[slotKey] ?? sl.exerciseId;
      const next = structuredClone(p);
      if (scope === 'today') {
        const k = `${p.cycle}-${st.view.week}-${day}`;
        next.subs[k] = { ...next.subs[k], [slotKey]: toId };
      } else if (scope === 'cycle') {
        const k = `c${p.cycle}`;
        next.subs[k] = { ...next.subs[k], [slotKey]: toId };
      } else {
        if (next.method.variant === 'original') throw new Error('Un método original es de solo lectura: duplícalo para cambiarlo para siempre.');
        const d = next.method.days.find((x) => x.day === srcDay)!;
        next.edits = [...next.edits, { date: new Date().toISOString(), description: `Sustituir ${fromId} por ${toId} (${srcDay})`, before: p.method }];
        d.slots[idx] = withSlotExercise(rawSlot, toId);
        // Limpia sustituciones temporales del mismo slot
        for (const k of Object.keys(next.subs)) delete next.subs[k][slotKey];
      }
      await saveProgram(next);

      // Calibración y rotación
      const from = st.exercises[fromId];
      const to = structuredClone(st.exercises[toId]);
      if (!to) return;
      const exUpd: Exercise[] = [];
      if (to.role === 'V' && to.factorHistory.length === 0 && from?.role === 'V' && from.ref === to.ref) {
        to.factor = from.factor; // sustitución con calibración: arranca con el f anterior
      }
      if (reason) {
        to.rotatedAtCycle = p.cycle;
        to.status = 'ok';
        if (to.role === 'V') to.startLoadFactor = 0.95; // rotation_v_factor
        // rotation_return: al volver a un ejercicio rotado, 90 % de su último registro
        const last = lastLoads(st.sessions)[toId];
        if (last) to.nextLoadKg = roundTo(last * 0.9, to.roundingKg ?? st.profile!.roundingKg);
        const ev: RotationEvent = {
          id: uid(), date: todayISO(), slotKey: `${srcDay}:${sl.type}:${fromId}`, fromId, toId, reason, cycle: p.cycle,
          ...(to.role === 'V' ? { startLoadFactor: 0.95 } : {}),
        };
        await db.rotations.put(ev);
        set({ rotations: [...get().rotations, ev] });
        if (from && from.status !== 'ok') exUpd.push({ ...from, status: 'ok' });
      }
      exUpd.push(to);
      await saveExercises(exUpd);
    },

    async markPain(exerciseId) {
      const ex = get().exercises[exerciseId];
      if (!ex) return;
      await saveExercises([{ ...ex, status: ex.status === 'pain' ? 'ok' : 'pain' }]);
    },

    async toggleCluster(slotKey) {
      const p = activeProgram(get());
      if (!p) return;
      await saveProgram({ ...p, clusterSlots: { ...p.clusterSlots, [slotKey]: !p.clusterSlots[slotKey] } });
    },

    async updateWeekOverride(fn) {
      const p = activeProgram(get());
      if (!p) return;
      const k = weekKey(p.cycle, get().view.week);
      await saveProgram({ ...p, weekOverrides: { ...p.weekOverrides, [k]: fn(structuredClone(p.weekOverrides[k] ?? {})) } });
    },

    async setBbbPct(pct) {
      const p = activeProgram(get());
      if (!p) return;
      await saveProgram({ ...p, bbbPct: pct });
    },

    async exportJSON() {
      const data = await exportBackup(db);
      const all = { ...data, customMethods: get().customMethods };
      return JSON.stringify(all, null, 1);
    },

    async importJSON(text, mode) {
      const raw = JSON.parse(text);
      const data = parseBackup(raw);
      await importBackup(db, data, mode);
      if (Array.isArray(raw.customMethods)) {
        const prev = mode === 'merge' ? get().customMethods : [];
        const ids = new Set(raw.customMethods.map((m: Method) => m.id));
        await db.kv.put({ key: 'customMethods', value: [...prev.filter((m) => !ids.has(m.id)), ...raw.customMethods] });
      }
      await get().init();
    },

    async resetAll() {
      await db.delete();
      await db.open();
      set({ profile: null, programs: [], sessions: [], cardio: [], cooper: [], recs: [], rotations: [], customMethods: [], lifts: emptyLifts, exercises: {} });
      await get().init();
    },
  };
});

export const ALL_METHODS = () => [...FACTORY_METHODS, ...useApp.getState().customMethods];
export { getWeek, LIFTS };
