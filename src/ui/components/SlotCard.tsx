import { useCallback, useState } from 'react';
import type { PlannedSet, PlannedSlot } from '../../engine/load';
import { fmtKg, fmtNum } from '../../engine/math';
import { ROLE_INFO, type DayKey, type SetLog } from '../../engine/types';
import { useApp } from '../../state/store';
import { NumInput, RestTimer, useLongPress } from './common';
import Substitute from './Substitute';

const KIND_LABEL: Record<string, string> = { main: '', backoff: 'back-off', t2: 'T2', supp: 'suplementario', acc: '', test: 'test' };

export default function SlotCard({ ps, day, logged }: { ps: PlannedSlot; day: DayKey; logged: SetLog[] }) {
  const toggleCluster = useApp((s) => s.toggleCluster);
  const ex = useApp((s) => (ps.exerciseId ? s.exercises[ps.exerciseId] : undefined));
  const [sub, setSub] = useState<null | 'manual' | 'stall' | 'pain'>(null);
  const canSwap = ps.slot.type === 'tier' || ps.slot.type === 'supp' || ps.slot.type === 'acc';
  const done = ps.sets.filter((s) => logged.some((l) => l.setIndex === s.index)).length;
  const isMain = ps.slot.type === 'main';

  return (
    <div className={`card ${isMain ? 'main' : ''} ${ps.gap ? 'gap' : ''}`}>
      <div className="row spread nowrap">
        <div className="grow">
          <h3 style={{ margin: 0 }}>{ps.name}</h3>
          <div className="row tiny muted" style={{ gap: 6 }}>
            {ps.role && <span className="badge">{ps.role} · {ROLE_INFO[ps.role].name}</span>}
            {ps.sets.length > 0 && <span className={`badge ${done === ps.sets.length ? 'ok' : ''}`}>{done}/{ps.sets.length}</span>}
            {ex?.status === 'stalled' && <span className="badge warn">estancado</span>}
            {ex?.status === 'pain' && <span className="badge danger">dolor</span>}
            {ex?.rotatedAtCycle != null && <span className="badge accent">calibración</span>}
          </div>
        </div>
        {canSwap && <button className="sm" onClick={() => setSub('manual')}>Cambiar</button>}
      </div>

      {ps.notes.map((n, i) => <div key={i} className={ps.gap ? 'note' : 'info'}>{n}</div>)}

      {ex?.status === 'stalled' && ps.role !== 'P' && (
        <div className="note">
          <b>Rotación sugerida.</b> {ex.name} lleva dos ciclos sin progresar.
          <div className="row" style={{ marginTop: 6 }}>
            <button className="sm" onClick={() => setSub('stall')}>Ver alternativas</button>
          </div>
        </div>
      )}

      {ps.clusterEligible && ps.sets.length > 0 && (
        <label className="check small">
          <input type="checkbox" checked={ps.clusterOn} onChange={() => toggleCluster(ps.slotKey)} />
          Cluster sets <span className="muted tiny">(mismas repeticiones y carga; no aplica a AMRAP, singles ni test)</span>
        </label>
      )}

      {ps.sets.map((s) => (
        <SetRow key={`${ps.slotKey}-${s.index}`} ps={ps} s={s} day={day} logged={logged.find((l) => l.setIndex === s.index)} />
      ))}

      {sub && ps.exerciseId && (
        <Substitute slotKey={ps.slotKey} currentId={ps.exerciseId} day={day} initialReason={sub} onClose={() => setSub(null)} />
      )}
    </div>
  );
}

function SetRow({ ps, s, day, logged }: { ps: PlannedSlot; s: PlannedSet; day: DayKey; logged?: SetLog }) {
  const logSet = useApp((st) => st.logSet);
  const removeSet = useApp((st) => st.removeSet);
  const [showF, setShowF] = useState(false);
  const [editing, setEditing] = useState(!logged);
  const [kg, setKg] = useState<number | undefined>(logged?.actualKg ?? s.kg ?? s.suggestedKg);
  const [reps, setReps] = useState<number | undefined>(logged?.reps ?? s.repsMax ?? s.reps);
  const [rir, setRir] = useState<number | undefined>(logged?.rir ?? s.rir);
  const [note, setNote] = useState(logged?.note ?? '');
  const [blocks, setBlocks] = useState<boolean[]>(() => (s.clusters ?? []).map(() => !!logged));
  const [rest, setRest] = useState(false);
  const lp = useLongPress(() => setShowF((x) => !x));
  const stopRest = useCallback(() => setRest(false), []);

  // Si cambia la carga planificada (p. ej. tras registrar la serie al RM), actualiza el valor por defecto.
  const plannedKey = `${s.kg}`;
  const [lastPlanned, setLastPlanned] = useState(plannedKey);
  if (plannedKey !== lastPlanned && !logged) {
    setLastPlanned(plannedKey);
    setKg(s.kg ?? s.suggestedKg);
  }

  const repsTxt = s.repsMax && s.repsMax !== s.reps ? `${s.reps}-${s.repsMax}` : `${s.reps}${s.amrap ? '+' : ''}`;
  // Una serie registrada muestra la carga planificada de ese día (instantánea), no la recalculada.
  const shownKg = logged ? logged.plannedKg ?? null : s.kg;
  const loadTxt = shownKg != null ? `${fmtKg(shownKg)} kg` : logged ? 'a criterio' : s.error ? 'pendiente' : s.suggestedKg != null ? `≈ ${fmtKg(s.suggestedKg)} kg` : 'a criterio';
  const label = KIND_LABEL[s.kind];

  async function save() {
    if (kg == null || reps == null) return;
    const critical = (s.kind === 'main' || s.kind === 'backoff' || s.kind === 'test') && s.kg != null && kg > s.kg * 1.1;
    if (critical && !window.confirm(`${fmtKg(kg)} kg es más de un 10 % por encima de lo planificado (${fmtKg(s.kg)} kg). ¿Registrar igualmente?`)) return;
    const log: SetLog = {
      exerciseId: ps.exerciseId!, slotKey: ps.slotKey, setIndex: s.index, kind: s.kind,
      plannedKg: s.kg ?? undefined, plannedReps: s.reps, plannedRepsMax: s.repsMax, plannedRir: s.rir,
      pct: s.pct, refTm: s.refTm, factor: s.factor, actualKg: kg, reps, rir, amrap: s.amrap || undefined,
      rmSet: s.rm || undefined, note: note || undefined,
    };
    if (s.clusters) log.clusterReps = s.clusters;
    await logSet(day, log);
    setEditing(false);
    setBlocks((b) => b.map(() => true));
  }

  return (
    <div className={`set ${logged ? 'done' : ''}`}>
      <div className="set-head" {...lp}>
        <div className="grow">
          <span className="muted small">S{s.index + 1}{label ? ` · ${label}` : ''} · </span>
          <span className="set-load mono">{repsTxt} × {loadTxt}</span>
          {s.rir != null && <span className="badge" style={{ marginLeft: 6 }}>RIR {s.rir}</span>}
          {s.amrap && <span className="badge warn" style={{ marginLeft: 6 }}>AMRAP</span>}
          {s.rm && <span className="badge accent" style={{ marginLeft: 6 }}>al {s.reps}RM</span>}
          {s.pct != null && s.base === 'tm' && <span className="muted tiny"> · {fmtNum(s.pct * 100, 1)} %</span>}
        </div>
        <button className="sm ghost" onClick={() => setShowF((x) => !x)} aria-label="Ver fórmula" title="Fórmula (o mantén pulsado)">ƒ</button>
      </div>
      {showF && <div className="formula">{s.formula}</div>}
      {s.error && !logged && <div className="note">{s.error}</div>}

      {s.clusters && (
        <div className="blocks" aria-label="Bloques del cluster">
          {s.clusters.map((c, i) => (
            <button
              key={i}
              className={`block-box ${blocks[i] ? 'on' : ''}`}
              onClick={() => {
                const next = blocks.map((b, j) => (j === i ? !b : b));
                setBlocks(next);
                // El descanso corto arranca al completar un bloque (no el último de la serie).
                if (!blocks[i] && i < s.clusters!.length - 1) setRest(true);
              }}
            >
              {c}
            </button>
          ))}
          <span className="tiny muted" style={{ alignSelf: 'center' }}>{s.intraRestSec} s entre bloques</span>
        </div>
      )}
      {rest && <RestTimer seconds={s.intraRestSec ?? 25} onDone={stopRest} label="Descanso entre bloques" />}

      {logged && !editing ? (
        <div className="row spread small" style={{ marginTop: 4 }}>
          <span className="mono">
            ✓ {fmtKg(logged.actualKg)} kg × {logged.reps}{logged.rir != null ? ` @ RIR ${logged.rir}` : ''}{logged.note ? ` · ${logged.note}` : ''}
          </span>
          <span className="row">
            <button className="sm" onClick={() => setEditing(true)}>Editar</button>
            <button className="sm danger" aria-label="Borrar serie" onClick={() => removeSet(day, ps.slotKey, s.index).then(() => setEditing(true))}>✕</button>
          </span>
        </div>
      ) : (
        <>
          <div className="set-inputs">
            <label>kg<NumInput value={kg} onChange={setKg} ariaLabel="Peso" /></label>
            <label>reps<NumInput value={reps} onChange={setReps} ariaLabel="Repeticiones" /></label>
            <label>RIR<NumInput value={rir} onChange={setRir} ariaLabel="RIR" /></label>
            <button className="ok" onClick={save} disabled={kg == null || reps == null} aria-label="Registrar serie">✓</button>
          </div>
          <input style={{ marginTop: 6 }} placeholder="Nota (opcional)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Nota" />
        </>
      )}
    </div>
  );
}
