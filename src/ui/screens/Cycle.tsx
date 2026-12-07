import { useState } from 'react';
import { buildDayPlan } from '../../engine/load';
import { DIFF_TEXT, getWeek, isDeloadWeek, totalWeeks, trainingDays, weekKey } from '../../engine/method';
import { fmtKg } from '../../engine/math';
import { DAYS, DAY_NAMES, DAY_SHORT, type DayKey, type LiftId } from '../../engine/types';

const SHORT: Record<LiftId, string> = { squat: 'Sentadilla', bench: 'Banca', deadlift: 'P. muerto', press: 'Militar' };
import { factoryMethod } from '../../methods';
import { activeProgram, useApp } from '../../state/store';
import type { Tab } from '../App';

export default function Cycle({ goTo }: { goTo: (t: Tab) => void }) {
  const st = useApp();
  const p = activeProgram(st);
  const [from, setFrom] = useState<DayKey>('mon');
  const [to, setTo] = useState<DayKey>('sun');
  const [busy, setBusy] = useState(false);
  if (!p || !st.profile) return <div className="card">No hay programa activo.</div>;
  const total = totalWeeks(p.method, p.cycle);
  const weeks = [...(p.week === 0 ? [0] : []), ...Array.from({ length: total }, (_, i) => i + 1)];
  const allDays = trainingDays(p.method);
  const viewWeek = st.view.week;
  const ov = p.weekOverrides[weekKey(p.cycle, viewWeek)] ?? {};

  const cell = (week: number, day: DayKey) => {
    const o = p.weekOverrides[weekKey(p.cycle, week)];
    const plan = buildDayPlan({
      method: p.method, program: p, cycle: p.cycle, week, day, lifts: st.lifts, exercises: st.exercises,
      roundingKg: st.profile!.roundingKg, cardio: st.profile!.cardio,
    });
    if (o?.skipped?.includes(day) && !plan.length) return <span className="muted">saltado</span>;
    const main = plan.find((x) => x.slot.type === 'main');
    if (main) {
      const top = Math.max(...main.sets.map((s) => s.kg ?? 0));
      const s = main.sets.find((x) => x.kg === top);
      return (
        <span>
          <b>{SHORT[main.lift!]}</b>
          <br />
          <span className="mono">{top ? `${fmtKg(top)} kg` : s?.rm ? 'al RM' : '—'}</span>
          {s && <span className="muted tiny"> ×{s.reps}{s.amrap ? '+' : ''}</span>}
        </span>
      );
    }
    const c = plan.find((x) => x.cardio);
    if (c) return <span style={{ color: 'var(--cardio)' }}>{c.cardio === 'vo2_4x4' ? '4×4' : 'Z2'}</span>;
    return <span className="muted">—</span>;
  };

  const adaptedPair = p.method.variant === 'original' ? p.method : undefined;
  const pairOriginal = !adaptedPair ? ['original_five31_bbb', 'original_gzcl_jt2'].map((id) => factoryMethod(id)!).find((m) => m.adaptedTo === p.baseMethodId) : undefined;
  const diffs = (adaptedPair ?? pairOriginal)?.diffs ?? [];

  return (
    <>
      <h1>Ciclo {p.cycle}</h1>
      <p className="muted small">{p.method.name} · semana actual: {p.week === 0 ? 'test inicial' : p.week} de {total}</p>

      <div className="card table-wrap">
        <table className="cycle-grid">
          <thead>
            <tr>
              <th>Sem.</th>
              {allDays.map((d) => <th key={d}>{DAY_SHORT[d]}</th>)}
            </tr>
          </thead>
          <tbody>
            {weeks.map((wk) => (
              <tr key={wk} onClick={() => st.setView({ week: wk })} style={{ cursor: 'pointer' }}>
                <th className={wk === p.week ? 'cur' : ''}>
                  {wk === 0 ? 'T' : wk}
                  {wk === p.week && ' ◀'}
                  <div className="tiny muted">{getWeek(p.method, p.cycle, wk)?.label ?? ''}</div>
                  {isDeloadWeek(p.method, p.cycle, wk, p.weekOverrides[weekKey(p.cycle, wk)]) && <span className="badge">descarga</span>}
                </th>
                {allDays.map((d) => <td key={d} className={wk === viewWeek ? 'cur' : ''}>{cell(wk, d)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="tiny muted">Toca una semana para seleccionarla. ◀ marca la semana actual.</p>
      </div>

      <div className="card">
        <h2>Semana {viewWeek === 0 ? 'de test inicial' : viewWeek}</h2>
        <div className="row">
          <button onClick={() => goTo('today')}>Ver en Hoy</button>
          {viewWeek !== p.week && (
            <button onClick={async () => { await st.setProgramWeek(viewWeek); st.notify(`Semana actual: ${viewWeek}`); }}>Fijar como semana actual</button>
          )}
        </div>
        <hr />
        <h3>Mover, saltar o repetir un día</h3>
        <div className="grid2">
          <label className="field">Día de la plantilla
            <select value={from} onChange={(e) => setFrom(e.target.value as DayKey)}>
              {DAYS.map((d) => <option key={d} value={d}>{DAY_NAMES[d]}</option>)}
            </select>
          </label>
          <label className="field">Hacia
            <select value={to} onChange={(e) => setTo(e.target.value as DayKey)}>
              {DAYS.map((d) => <option key={d} value={d}>{DAY_NAMES[d]}</option>)}
            </select>
          </label>
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={() => st.updateWeekOverride((o) => ({ ...o, moved: { ...o.moved, [from]: to } }))}>Mover</button>
          <button onClick={() => st.updateWeekOverride((o) => ({ ...o, repeated: [...(o.repeated ?? []), { from, to }] }))}>Repetir</button>
          <button onClick={() => st.updateWeekOverride((o) => ({ ...o, skipped: o.skipped?.includes(from) ? o.skipped.filter((x) => x !== from) : [...(o.skipped ?? []), from] }))}>
            {ov.skipped?.includes(from) ? 'Recuperar' : 'Saltar'} {DAY_SHORT[from]}
          </button>
        </div>
        <label className="check">
          <input type="checkbox" checked={!!ov.deload} onChange={(e) => st.updateWeekOverride((o) => ({ ...o, deload: e.target.checked }))} />
          Marcar esta semana como descarga
        </label>
        {(ov.moved || ov.skipped?.length || ov.repeated?.length || ov.deload) && (
          <div className="info small">
            {Object.entries(ov.moved ?? {}).map(([a, b]) => <div key={a}>{DAY_NAMES[a as DayKey]} → {DAY_NAMES[b as DayKey]}</div>)}
            {(ov.repeated ?? []).map((r, i) => <div key={i}>Repetir {DAY_NAMES[r.from]} el {DAY_NAMES[r.to]}</div>)}
            {(ov.skipped ?? []).map((d) => <div key={d}>{DAY_NAMES[d]} saltado</div>)}
            {ov.deload && <div>Descarga manual</div>}
            <button className="sm" style={{ marginTop: 6 }} onClick={() => st.updateWeekOverride(() => ({}))}>Deshacer cambios de la semana</button>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Cerrar la semana {p.week === 0 ? 'de test' : p.week}</h2>
        <p className="small muted">
          Evalúa las reglas del método ({p.method.rules.join(', ')}) y avanza a la siguiente semana
          {p.week === total ? '; como es la última, cierra el ciclo y empieza el ciclo ' + (p.cycle + 1) : ''}. Nada se aplica sin tu confirmación en Revisión.
        </p>
        <button className="primary block" disabled={busy} onClick={async () => {
          if (!window.confirm(`¿Cerrar la semana ${p.week === 0 ? 'de test' : p.week}${p.week === total ? ' y el ciclo' : ''}?`)) return;
          setBusy(true);
          const r = await st.closeWeek();
          setBusy(false);
          st.notify(`${r.newCycle ? 'Ciclo cerrado' : 'Semana cerrada'} · ${r.recs} recomendación(es)`);
          if (r.recs) goTo('review');
        }}>
          Cerrar semana{p.week === total ? ' y ciclo' : ''}
        </button>
      </div>

      {diffs.length > 0 && (
        <details className="card">
          <summary>Diferencias entre original y adaptado</summary>
          <ul className="small">
            {diffs.map((d) => <li key={d}>{DIFF_TEXT[d] ?? d}</li>)}
          </ul>
        </details>
      )}
    </>
  );
}
