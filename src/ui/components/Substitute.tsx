import { useState } from 'react';
import { todayISO } from '../../db';
import { ROLE_INFO, type DayKey, type RotationEvent } from '../../engine/types';
import { activeProgram, useApp } from '../../state/store';
import { Modal } from './common';
import ExerciseForm from './ExerciseForm';

type Scope = 'today' | 'cycle' | 'forever';

export default function Substitute({ slotKey, currentId, day, initialReason, onClose }: {
  slotKey: string;
  currentId: string;
  day: DayKey;
  initialReason: 'manual' | 'stall' | 'pain';
  onClose: () => void;
}) {
  const st = useApp();
  const cur = st.exercises[currentId];
  const program = activeProgram(st);
  const [scope, setScope] = useState<Scope>(initialReason === 'manual' ? 'today' : 'forever');
  const [reason, setReason] = useState<RotationEvent['reason'] | 'none'>(initialReason === 'manual' ? 'none' : initialReason);
  const [otherRoles, setOtherRoles] = useState(false);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState('');
  if (!cur) return null;
  // Un principal (rol P) no rota; en un slot suplementario solo se puede cambiar por una variante del mismo levantamiento.
  const isP = cur.role === 'P';
  const alts = isP
    ? Object.values(st.exercises).filter((e) => e.role === 'V' && e.ref === cur.ref)
    : cur.altIds.map((id) => st.exercises[id]).filter(Boolean);
  const sameRole = isP ? [] : Object.values(st.exercises).filter((e) => e.role === cur.role && e.id !== cur.id && !cur.altIds.includes(e.id));
  const others = isP ? [] : Object.values(st.exercises).filter((e) => e.role !== cur.role && e.role !== 'P');
  const isOriginal = program?.method.variant === 'original';
  const openToday = st.rotations.filter((r) => r.date === todayISO()).length;

  async function choose(toId: string) {
    const to = st.exercises[toId];
    if (to.role !== cur.role && !isP && !window.confirm(
      `${to.name} es de rol ${ROLE_INFO[to.role].name}, distinto del original (${ROLE_INFO[cur.role].name}).\n\nRequisito del rol original:\n• ${ROLE_INFO[cur.role].requirements.join('\n• ')}\n\n¿Sustituir igualmente?`,
    )) return;
    if (reason !== 'none' && openToday > 0 && !window.confirm('Ya hay una rotación abierta hoy. Rotar varios ejercicios a la vez dificulta saber qué funciona. ¿Continuar?')) return;
    try {
      await st.substitute(slotKey, toId, scope, day, reason === 'none' ? undefined : reason);
      st.notify(`${cur.name} → ${to.name} (${scope === 'today' ? 'hoy' : scope === 'cycle' ? 'este ciclo' : 'siempre'})`);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  if (creating) {
    return (
      <Modal title="Ejercicio propio" onClose={() => setCreating(false)}>
        <ExerciseForm fixedRole={otherRoles ? undefined : cur.role} onCancel={() => setCreating(false)} onSaved={(ex) => { setCreating(false); choose(ex.id); }} />
      </Modal>
    );
  }

  return (
    <Modal title={`Sustituir ${cur.name}`} onClose={onClose}>
      <p className="small muted">Rol {cur.role} · {ROLE_INFO[cur.role].name}. Solo se listan ejercicios del mismo rol.</p>
      {cur.fatigueNote && <div className="note">{cur.fatigueNote}</div>}
      <h3>Alcance</h3>
      <div className="chips">
        {(['today', 'cycle', 'forever'] as Scope[]).map((s) => (
          <button key={s} className={`chip ${scope === s ? 'on' : ''}`} disabled={s === 'forever' && isOriginal} onClick={() => setScope(s)}>
            {s === 'today' ? 'Solo hoy' : s === 'cycle' ? 'Este ciclo' : 'Siempre (copia del método)'}
          </button>
        ))}
      </div>
      {isOriginal && <p className="tiny muted">El método original es de solo lectura: para cambiarlo para siempre, duplícalo en Ajustes.</p>}
      <h3 style={{ marginTop: 10 }}>Motivo</h3>
      <div className="chips">
        {([['none', 'Cambio puntual'], ['manual', 'Rotación'], ['stall', 'Estancado'], ['pain', 'Dolor']] as const).map(([k, l]) => (
          <button key={k} className={`chip ${reason === k ? 'on' : ''}`} onClick={() => setReason(k)}>{l}</button>
        ))}
      </div>
      {reason !== 'none' && (
        <p className="tiny muted">
          La rotación queda registrada. El nuevo ejercicio se etiqueta "calibración" y no podrá marcarse estancado durante dos ciclos.
          {cur.role === 'V' && ' En rol V arranca al 95 % de la carga predicha hasta calibrar f con una serie a RIR 2.'}
        </p>
      )}
      {openToday > 0 && reason !== 'none' && <div className="note">Ya hay {openToday} rotación abierta hoy.</div>}
      {err && <div className="error">{err}</div>}

      <h3 style={{ marginTop: 10 }}>Sugeridos</h3>
      <div className="stack">
        {alts.map((e) => (
          <button key={e.id} className="block" style={{ textAlign: 'left' }} onClick={() => choose(e.id)}>
            <b>{e.name}</b> {e.fatigueNote && <span className="tiny muted">· {e.fatigueNote}</span>}
          </button>
        ))}
        {sameRole.map((e) => (
          <button key={e.id} className="block ghost" style={{ textAlign: 'left' }} onClick={() => choose(e.id)}>{e.name}{e.custom ? ' · propio' : ''}</button>
        ))}
      </div>
      <label className="check small" style={{ marginTop: 8 }}>
        <input type="checkbox" checked={otherRoles} onChange={(e) => setOtherRoles(e.target.checked)} /> Mostrar ejercicios de otros roles
      </label>
      {otherRoles && (
        <>
          <div className="note">Requisito del rol original ({ROLE_INFO[cur.role].name}): {ROLE_INFO[cur.role].requirements.join('; ')}.</div>
          <div className="stack">
            {others.map((e) => (
              <button key={e.id} className="block ghost" style={{ textAlign: 'left' }} onClick={() => choose(e.id)}>
                {e.name} <span className="badge warn">{e.role}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <button className="block" style={{ marginTop: 10 }} onClick={() => setCreating(true)}>+ Elegir otro: crear ejercicio propio</button>
    </Modal>
  );
}
