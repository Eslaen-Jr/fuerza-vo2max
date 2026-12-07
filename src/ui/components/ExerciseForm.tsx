import { useState } from 'react';
import { uid } from '../../db';
import { LIFTS, LIFT_NAMES, ROLES, ROLE_INFO, type Exercise, type LiftId, type Role } from '../../engine/types';
import { useApp } from '../../state/store';
import { Field, NumInput } from './common';

/** Crear o editar un ejercicio. Un ejercicio propio se guarda solo con rol asignado y comprobación del requisito. */
export default function ExerciseForm({ initial, fixedRole, onSaved, onCancel }: {
  initial?: Exercise;
  fixedRole?: Role;
  onSaved: (ex: Exercise) => void;
  onCancel: () => void;
}) {
  const save = useApp((s) => s.saveExercise);
  const all = useApp((s) => s.exercises);
  const [name, setName] = useState(initial?.name ?? '');
  const [role, setRole] = useState<Role | ''>(initial?.role ?? fixedRole ?? '');
  const [free, setFree] = useState(initial?.free ?? true);
  const [ref, setRef] = useState<LiftId>(initial?.ref ?? 'squat');
  const [factor, setFactor] = useState<number | undefined>(initial?.factor ?? 0.8);
  const [sets, setSets] = useState<number | undefined>(initial?.defaults?.sets ?? 3);
  const [rmin, setRmin] = useState<number | undefined>(initial?.defaults?.reps[0] ?? 8);
  const [rmax, setRmax] = useState<number | undefined>(initial?.defaults?.reps[1] ?? 12);
  const [rir, setRir] = useState<number | undefined>(initial?.defaults?.rir);
  const [rounding, setRounding] = useState<number | undefined>(initial?.roundingKg);
  const [increment, setIncrement] = useState<number | undefined>(initial?.incrementKg);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [alts, setAlts] = useState<string[]>(initial?.altIds ?? []);
  const reqs = role ? ROLE_INFO[role].requirements : [];
  const [checked, setChecked] = useState<boolean[]>(() => reqs.map(() => !!initial));
  const isNew = !initial;
  const needsCheck = isNew || initial?.custom;
  const allChecked = !needsCheck || (reqs.length > 0 && checked.length === reqs.length && checked.every(Boolean));
  const valid = name.trim() && role && allChecked && (free || (factor ?? 0) > 0);
  const sameRole = Object.values(all).filter((e) => e.role === role && e.id !== initial?.id);

  return (
    <div className="stack">
      <Field label="Nombre"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Rol">
        <select
          value={role}
          disabled={!!fixedRole || (!!initial && !initial.custom)}
          onChange={(e) => { const r = e.target.value as Role; setRole(r); setChecked(ROLE_INFO[r].requirements.map(() => false)); }}
        >
          <option value="">Elige un rol…</option>
          {ROLES.filter((r) => r !== 'P' || initial?.role === 'P').map((r) => <option key={r} value={r}>{r} · {ROLE_INFO[r].name}</option>)}
        </select>
      </Field>
      {role && needsCheck && (
        <div className="info">
          <b>Requisito del rol {ROLE_INFO[role].name}</b> — confirma cada punto:
          {reqs.map((r, i) => (
            <label key={i} className="check small">
              <input type="checkbox" checked={!!checked[i]} onChange={(e) => setChecked(reqs.map((_, j) => (j === i ? e.target.checked : !!checked[j])))} />
              {r}
            </label>
          ))}
        </div>
      )}
      {role !== 'P' && (
        <label className="check"><input type="checkbox" checked={!free} onChange={(e) => setFree(!e.target.checked)} /> Deriva de un levantamiento con factor f</label>
      )}
      {!free && (
        <div className="grid2">
          <Field label="Levantamiento">
            <select value={ref} onChange={(e) => setRef(e.target.value as LiftId)}>
              {LIFTS.map((l) => <option key={l} value={l}>{LIFT_NAMES[l]}</option>)}
            </select>
          </Field>
          <Field label="Factor f"><NumInput value={factor} onChange={setFactor} /></Field>
        </div>
      )}
      <div className="grid4">
        <Field label="Series"><NumInput value={sets} onChange={setSets} /></Field>
        <Field label="Reps mín"><NumInput value={rmin} onChange={setRmin} /></Field>
        <Field label="Reps máx"><NumInput value={rmax} onChange={setRmax} /></Field>
        <Field label="RIR"><NumInput value={rir} onChange={setRir} /></Field>
      </div>
      <div className="grid2">
        <Field label="Redondeo propio (kg)"><NumInput value={rounding} onChange={setRounding} placeholder="General" /></Field>
        <Field label="Incremento mínimo (kg)"><NumInput value={increment} onChange={setIncrement} placeholder="2,5" /></Field>
      </div>
      {role && role !== 'P' && (
        <Field label="Alternativas (mismo rol, en orden de preferencia)">
          <div className="chips" style={{ flexWrap: 'wrap' }}>
            {sameRole.map((e) => (
              <button key={e.id} className={`chip ${alts.includes(e.id) ? 'on' : ''}`} onClick={() => setAlts(alts.includes(e.id) ? alts.filter((x) => x !== e.id) : [...alts, e.id])}>
                {e.name}
              </button>
            ))}
          </div>
        </Field>
      )}
      <Field label="Notas"><textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <div className="row">
        <button className="primary grow" disabled={!valid} onClick={async () => {
          const ex: Exercise = {
            ...(initial ?? { factorHistory: [], custom: true, altIds: [] }),
            id: initial?.id ?? `u_${uid().slice(0, 8)}`,
            name: name.trim(),
            role: role as Role,
            free: role === 'P' ? false : free,
            ref: free && role !== 'P' ? undefined : role === 'P' ? initial?.ref : ref,
            factor: free ? 1 : factor ?? 1,
            defaults: sets && rmin ? { sets, reps: [rmin, Math.max(rmin, rmax ?? rmin)], ...(rir != null ? { rir } : {}) } : undefined,
            roundingKg: rounding || undefined,
            incrementKg: increment || undefined,
            notes: notes || undefined,
            altIds: alts,
          } as Exercise;
          if (initial && ex.factor !== initial.factor) ex.factorHistory = [...ex.factorHistory, { date: new Date().toISOString().slice(0, 10), f: ex.factor, reason: 'Editado a mano' }];
          await save(ex);
          onSaved(ex);
        }}>Guardar</button>
        <button onClick={onCancel}>Cancelar</button>
      </div>
      {!allChecked && role && <p className="tiny muted">Marca todos los requisitos del rol para guardar.</p>}
    </div>
  );
}
