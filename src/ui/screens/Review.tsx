import { useMemo, useState } from 'react';
import { computeTM, e1rmWithRir, fmtKg, fmtNum, roundTo } from '../../engine/math';
import { getWeek } from '../../engine/method';
import { RULE_NAMES } from '../../engine/rules';
import { LIFTS, LIFT_NAMES, type LiftId, type Recommendation } from '../../engine/types';
import { activeProgram, useApp } from '../../state/store';
import { NumInput } from '../components/common';

function targetLabel(r: Recommendation, names: Record<string, string>): string {
  const t = r.target;
  switch (t.type) {
    case 'lift': return `${LIFT_NAMES[t.id]} · ${t.field === 'tmKg' ? 'TM' : t.field === 'rmKg' ? 'RM' : 'retener TM'}`;
    case 'exercise': return `${names[t.id] ?? t.id} · ${t.field === 'factor' ? 'factor f' : t.field === 'nextLoadKg' ? 'próxima carga' : 'estado'}`;
    case 'program': return t.field === 'bbbIndex' ? 'Escalón BBB' : `Ajuste de carga ${t.key ?? ''}`;
    case 'profile': return t.field === 'hrMaxMeasured' ? 'FCmáx medida' : t.field === 'z2TargetMin' ? 'Duración de zona 2' : 'Potencia objetivo 4×4';
    default: return 'Aviso';
  }
}

const fmtVal = (v: unknown) => (typeof v === 'number' ? fmtNum(v, 3) : typeof v === 'boolean' ? (v ? 'sí' : 'no') : String(v ?? '—'));

function RecCard({ r }: { r: Recommendation }) {
  const st = useApp();
  const names = useMemo(() => Object.fromEntries(Object.values(st.exercises).map((e) => [e.id, e.name])), [st.exercises]);
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState<number | undefined>(typeof r.to === 'number' ? r.to : undefined);
  const info = r.target.type === 'info';
  const numeric = typeof r.to === 'number';
  return (
    <div className="card">
      <div className="row spread">
        <span className="badge accent">{RULE_NAMES[r.ruleId] ?? r.ruleId}</span>
        <span className="tiny muted">{r.cycle ? `C${r.cycle}` : ''}{r.week != null ? ` · S${r.week}` : ''}</span>
      </div>
      <h3 style={{ marginTop: 6 }}>{targetLabel(r, names)}</h3>
      {!info && <p className="mono"><span className="muted">{fmtVal(r.from)}</span> → <b>{fmtVal(r.to)}</b>{r.deferred && <span className="badge warn" style={{ marginLeft: 6 }}>al ciclo siguiente</span>}</p>}
      <p className="small">{r.text}</p>
      {r.status === 'pending' ? (
        editing ? (
          <div className="row">
            <div className="grow"><NumInput value={val} onChange={setVal} ariaLabel="Valor editado" /></div>
            <button className="primary" disabled={val == null} onClick={() => st.decideRec(r.id, 'apply', val)}>Aplicar</button>
            <button onClick={() => setEditing(false)}>Cancelar</button>
          </div>
        ) : (
          <div className="row">
            {info ? (
              <button className="primary" onClick={() => st.decideRec(r.id, 'apply')}>Entendido</button>
            ) : (
              <>
                <button className="primary" onClick={() => st.decideRec(r.id, 'apply')}>Aplicar</button>
                {numeric && <button onClick={() => setEditing(true)}>Editar</button>}
              </>
            )}
            <button onClick={() => st.decideRec(r.id, 'ignore')}>Ignorar</button>
          </div>
        )
      ) : (
        <span className={`badge ${r.status === 'applied' ? 'ok' : r.status === 'scheduled' ? 'warn' : ''}`}>
          {r.status === 'applied' ? 'aplicada' : r.status === 'scheduled' ? 'programada para el ciclo siguiente' : 'ignorada'}
          {r.decidedAt ? ` · ${r.decidedAt.slice(0, 10)}` : ''}
        </span>
      )}
    </div>
  );
}

function TestAssistant() {
  const st = useApp();
  const p = activeProgram(st);
  const testSets = st.sessions
    .filter((s) => p && s.programId === p.id && s.cycle === p.cycle && getWeek(p.method, p.cycle, s.week)?.test)
    .flatMap((s) => s.sets.filter((x) => x.kind === 'test' || x.rmSet));
  const init = Object.fromEntries(LIFTS.map((l) => {
    const best = testSets.filter((s) => s.exerciseId === l).sort((a, b) => e1rmWithRir(b.actualKg, b.reps, b.rir) - e1rmWithRir(a.actualKg, a.reps, a.rir))[0];
    return [l, { kg: best?.actualKg, reps: best?.reps ?? 1, rir: best?.rir ?? 0 }];
  })) as Record<LiftId, { kg?: number; reps?: number; rir?: number }>;
  const [v, setV] = useState(init);
  const profile = st.profile!;
  return (
    <details className="card" open={testSets.length > 0}>
      <summary>Asistente de la semana de test</summary>
      <p className="small muted">Introduce tu mejor single (o la serie más pesada con su RIR). Se propone RM = single, o RM estimado si RIR &gt; 0, y TM = {Math.round(profile.tmPct * 100)} %.</p>
      {LIFTS.map((l) => {
        const x = v[l];
        const est = x.kg && x.reps ? roundTo(e1rmWithRir(x.kg, x.reps, x.rir), 0.5) : undefined;
        return (
          <div key={l} style={{ marginBottom: 8 }}>
            <div className="row spread"><b>{LIFT_NAMES[l]}</b><span className="tiny muted">RM actual {fmtKg(st.lifts[l].rmKg)}</span></div>
            <div className="grid4" style={{ gridTemplateColumns: '1.3fr 1fr 1fr 1.4fr', alignItems: 'end' }}>
              <label className="field">kg<NumInput value={x.kg} onChange={(kg) => setV({ ...v, [l]: { ...x, kg } })} /></label>
              <label className="field">reps<NumInput value={x.reps} onChange={(reps) => setV({ ...v, [l]: { ...x, reps } })} /></label>
              <label className="field">RIR<NumInput value={x.rir} onChange={(rir) => setV({ ...v, [l]: { ...x, rir } })} /></label>
              <span className="small mono">{est ? `RM ${fmtKg(est)} · TM ${fmtKg(computeTM(est, profile.tmPct, profile.roundingKg))}` : ''}</span>
            </div>
          </div>
        );
      })}
      <button className="primary block" onClick={async () => {
        const n = await st.submitTestResults(LIFTS.map((l) => ({ lift: l, kg: v[l].kg ?? 0, reps: v[l].reps ?? 1, rir: v[l].rir ?? 0 })));
        st.notify(`${n} propuesta(s) de RM y TM`);
      }}>Proponer RM y TM</button>
    </details>
  );
}

export default function Review() {
  const recs = useApp((s) => s.recs);
  const pending = recs.filter((r) => r.status === 'pending').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const scheduled = recs.filter((r) => r.status === 'scheduled');
  const history = recs.filter((r) => r.status === 'applied' || r.status === 'ignored').sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? '')).slice(0, 30);
  const decide = useApp((s) => s.decideRec);
  const mode = useApp((s) => s.profile?.applyMode);
  return (
    <>
      <h1>Revisión</h1>
      <p className="muted small">El motor propone cambios al registrar series, cerrar sesiones, semanas y ciclos. Nada se aplica sin tu confirmación{mode === 'auto_factors' ? ' (salvo los factores f, por tu ajuste)' : ''}.</p>
      {mode === 'off' && <div className="note">Las recomendaciones automáticas están desactivadas en Ajustes.</div>}
      <TestAssistant />
      <h2 style={{ marginTop: 14 }}>Pendientes ({pending.length})</h2>
      {pending.length > 1 && (
        <div className="row">
          <button className="sm" onClick={async () => { for (const r of pending.filter((x) => x.target.type === 'info')) await decide(r.id, 'ignore'); }}>Descartar avisos</button>
        </div>
      )}
      {pending.length === 0 && <p className="muted">No hay recomendaciones pendientes.</p>}
      {pending.map((r) => <RecCard key={r.id} r={r} />)}
      {scheduled.length > 0 && (<><h2>Programadas para el ciclo siguiente</h2>{scheduled.map((r) => <RecCard key={r.id} r={r} />)}</>)}
      {history.length > 0 && (
        <details className="card">
          <summary>Historial de decisiones</summary>
          {history.map((r) => <RecCard key={r.id} r={r} />)}
        </details>
      )}
    </>
  );
}
