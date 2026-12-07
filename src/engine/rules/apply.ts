// Aplicación pura de una recomendación aceptada.
import { computeTM } from '../math';
import type { Exercise, LiftId, LiftState, Profile, ProgramInstance, Recommendation } from '../types';

export interface ApplyState {
  lifts: Record<LiftId, LiftState>;
  exercises: Record<string, Exercise>;
  program?: ProgramInstance;
  profile: Profile;
}

export interface ApplyResult {
  lifts?: LiftState[];
  exercises?: Exercise[];
  program?: ProgramInstance;
  profile?: Profile;
}

/** Devuelve las entidades modificadas. `value` permite aplicar un valor editado por el usuario. */
export function applyRecommendation(st: ApplyState, rec: Recommendation, date: string, value?: number | string | boolean): ApplyResult {
  const v = value ?? rec.to;
  const reason = `${rec.ruleId}: ${rec.text}`;
  const t = rec.target;
  switch (t.type) {
    case 'lift': {
      const L = structuredClone(st.lifts[t.id]);
      if (t.field === 'holdTm') {
        if (!st.program) return {};
        const p = structuredClone(st.program);
        p.holdTm = { ...p.holdTm, [t.id]: !!v };
        return { program: p };
      }
      if (t.field === 'rmKg') {
        L.rmKg = Number(v);
        if (!L.tmOverride) {
          let tm = computeTM(L.rmKg, st.profile.tmPct, st.profile.roundingKg);
          if (rec.hold || st.program?.holdTm?.[t.id]) tm = Math.min(tm, L.tmKg);
          L.tmKg = tm;
        }
      } else {
        L.tmKg = Number(v);
        L.tmOverride = false;
      }
      L.history = [...L.history, { date, rmKg: L.rmKg, tmKg: L.tmKg, reason }];
      return { lifts: [L] };
    }
    case 'exercise': {
      const ex = structuredClone(st.exercises[t.id]);
      if (!ex) return {};
      if (t.field === 'factor') {
        ex.factor = Number(v);
        ex.factorHistory = [...ex.factorHistory, { date, f: ex.factor, reason }];
        delete ex.startLoadFactor; // rotation_v_factor: deja de aplicarse al calibrar
      } else if (t.field === 'nextLoadKg') {
        ex.nextLoadKg = Number(v);
      } else if (t.field === 'status') {
        ex.status = v as Exercise['status'];
      }
      return { exercises: [ex] };
    }
    case 'program': {
      if (!st.program) return {};
      const p = structuredClone(st.program);
      if (t.field === 'bbbIndex') p.bbbIndex = Number(v);
      if (t.field === 'loadAdjust' && t.key) p.loadAdjust = { ...p.loadAdjust, [t.key]: Number(v) };
      return { program: p };
    }
    case 'profile': {
      const pr = structuredClone(st.profile);
      if (t.field === 'hrMaxMeasured') pr.hrMaxMeasured = Number(v);
      if (t.field === 'z2TargetMin') { pr.z2TargetMin = Number(v); pr.z2LastIncrease = date; }
      if (t.field === 'vo2TargetPowerW') pr.vo2TargetPowerW = Number(v);
      return { profile: pr };
    }
    default:
      return {};
  }
}
