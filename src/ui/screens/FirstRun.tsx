import { useState } from 'react';
import { computeTM, fmtKg } from '../../engine/math';
import { LIFTS, LIFT_NAMES, type LiftId } from '../../engine/types';
import { DEFAULT_RM } from '../../db/seed';
import { FACTORY_METHODS } from '../../methods';
import { useApp } from '../../state/store';
import { Field, NumInput } from '../components/common';

export default function FirstRun() {
  const firstRun = useApp((s) => s.firstRun);
  const [rm, setRm] = useState<Record<LiftId, number | undefined>>({ ...DEFAULT_RM });
  const [bw, setBw] = useState<number | undefined>(73);
  const [age, setAge] = useState<number | undefined>(25);
  const [methodId, setMethodId] = useState('dup_peak');
  const [busy, setBusy] = useState(false);
  const valid = LIFTS.every((l) => (rm[l] ?? 0) > 0) && (bw ?? 0) > 0 && (age ?? 0) >= 10;

  return (
    <div className="app">
      <h1>Fuerza + VO2max</h1>
      <p className="muted">Configura tus datos de partida. Todo se puede cambiar después en Ajustes. Los datos se guardan solo en este dispositivo.</p>
      <div className="card">
        <h2>RM por levantamiento</h2>
        <div className="grid2">
          {LIFTS.map((l) => (
            <Field key={l} label={`${LIFT_NAMES[l]} (kg)`}>
              <NumInput value={rm[l]} onChange={(v) => setRm({ ...rm, [l]: v })} ariaLabel={`RM ${LIFT_NAMES[l]}`} />
              <span className="tiny">TM 90 %: {rm[l] ? fmtKg(computeTM(rm[l]!)) : '—'} kg</span>
            </Field>
          ))}
        </div>
      </div>
      <div className="card grid2">
        <Field label="Peso corporal (kg)"><NumInput value={bw} onChange={setBw} /></Field>
        <Field label="Edad"><NumInput value={age} onChange={setAge} /></Field>
      </div>
      <div className="card">
        <h2>Método</h2>
        <select value={methodId} onChange={(e) => setMethodId(e.target.value)} aria-label="Método">
          {FACTORY_METHODS.map((m) => (
            <option key={m.id} value={m.id}>{m.name}{m.variant === 'original' ? ' · original' : ''}</option>
          ))}
        </select>
      </div>
      <button
        className="primary block"
        disabled={!valid || busy}
        onClick={async () => {
          setBusy(true);
          await firstRun({ rm: rm as Record<LiftId, number>, bodyWeightKg: bw!, age: age!, methodId });
        }}
      >
        Empezar
      </button>
    </div>
  );
}
