import { useMemo, useState } from 'react';
import { buildDayPlan, rmWeightsFromSets } from '../../engine/load';
import { getWeek, totalWeeks, trainingDays, weekKey, weekLabel } from '../../engine/method';
import { DAYS, DAY_NAMES, DAY_SHORT, type CardioLog } from '../../engine/types';
import { activeProgram, findSession, lastLoads, useApp } from '../../state/store';
import CardioSession from '../components/CardioSession';
import SlotCard from '../components/SlotCard';
import type { Tab } from '../App';

export default function Today({ goTo }: { goTo: (t: Tab) => void }) {
  const st = useApp();
  const p = activeProgram(st);
  const [cardio, setCardio] = useState<null | 'vo2_4x4' | 'zone2' | 'other'>(null);
  const { week, day } = st.view;

  const session = findSession(st, p, week, day);
  const plan = useMemo(() => {
    if (!p || !st.profile) return [];
    return buildDayPlan({
      method: p.method, program: p, cycle: p.cycle, week, day, lifts: st.lifts, exercises: st.exercises,
      roundingKg: st.profile.roundingKg, cardio: st.profile.cardio, tight: session?.tight,
      rmWeights: rmWeightsFromSets(session?.sets ?? []), lastLoads: lastLoads(st.sessions),
    });
  }, [p, st.profile, st.lifts, st.exercises, st.sessions, week, day, session]);

  if (!p) return <div className="card">No hay programa activo. Elige un método en Ajustes.</div>;

  const total = totalWeeks(p.method, p.cycle);
  const weeks = [...(p.week === 0 ? [0] : []), ...Array.from({ length: total }, (_, i) => i + 1)];
  const ov = p.weekOverrides[weekKey(p.cycle, week)];
  const tDays = trainingDays(p.method, ov);
  const w = getWeek(p.method, p.cycle, week);
  const todaysCardio: CardioLog[] = st.cardio.filter((c) => c.date === session?.date || c.date === new Date().toISOString().slice(0, 10));
  const strength = plan.filter((s) => !s.cardio);

  return (
    <>
      <div className="row spread">
        <div className="grow">
          <h1>{DAY_NAMES[day]}</h1>
          <div className="muted small">
            {p.method.name}{p.method.variant === 'original' ? ' · original' : ''} · Ciclo {p.cycle} · {weekLabel(p.method, p.cycle, week)}
            {week !== p.week && <span className="badge warn" style={{ marginLeft: 6 }}>vista, no es la semana actual ({p.week})</span>}
          </div>
        </div>
      </div>

      <div className="chips" aria-label="Semana" style={{ marginTop: 8 }}>
        {weeks.map((wk) => (
          <button key={wk} className={`chip ${wk === week ? 'on' : ''} ${wk === p.week ? 'current' : ''}`} onClick={() => st.setView({ week: wk })}>
            {wk === 0 ? 'Test' : `S${wk}`}{getWeek(p.method, p.cycle, wk)?.test && wk !== 0 ? ' · test' : ''}
          </button>
        ))}
      </div>
      <div className="chips" aria-label="Día">
        {DAYS.map((d) => (
          <button key={d} className={`chip ${d === day ? 'on' : ''} ${tDays.includes(d) ? 'has' : ''}`} onClick={() => st.setView({ day: d })}>
            {DAY_SHORT[d]}
          </button>
        ))}
      </div>

      {w?.test && (
        <div className="info">Semana de test: haz tu single máximo en cada levantamiento. Al cerrarla, Revisión propone los nuevos RM y TM (también puedes usar el asistente de test).</div>
      )}

      {plan.length === 0 && (
        <div className="card">
          <h2>Descanso</h2>
          <p className="muted">No hay sesión programada este día.</p>
          <button onClick={() => setCardio('other')}>Registrar cardio libre</button>
        </div>
      )}

      {strength.length > 0 && (
        <div className="card">
          <div className="row spread">
            <b>Hoy voy justo</b>
            <span className="muted tiny">se anota en la sesión</span>
          </div>
          <div className="chips" style={{ marginTop: 6 }}>
            <button className={`chip ${!session?.tight ? 'on' : ''}`} onClick={() => st.setSessionMeta(day, { tight: undefined })}>Normal</button>
            <button className={`chip ${session?.tight === 'load' ? 'on' : ''}`} onClick={() => st.setSessionMeta(day, { tight: 'load' })}>Cargas −5 %</button>
            <button className={`chip ${session?.tight === 'sets' ? 'on' : ''}`} onClick={() => st.setSessionMeta(day, { tight: 'sets' })}>Una serie menos</button>
          </div>
        </div>
      )}

      {plan.map((ps) =>
        ps.cardio ? (
          <div key={ps.slotKey} className="card cardio">
            <div className="row spread">
              <div>
                <h3 style={{ margin: 0 }}>{ps.name}</h3>
                <span className="muted small">
                  {ps.cardio === 'vo2_4x4' ? '4 × 4 min fuerte, 3 min suave' : `${st.profile!.z2TargetMin} min suaves`}
                </span>
              </div>
              <button className="primary" onClick={() => setCardio(ps.cardio!)}>Empezar</button>
            </div>
            {ps.notes.map((n, i) => <div key={i} className="info">{n}</div>)}
            {todaysCardio.filter((c) => c.kind === ps.cardio).map((c) => (
              <div key={c.id} className="badge ok" style={{ marginTop: 6 }}>✓ registrada: {c.durationMin ?? '—'} min{c.avgHr ? ` · ${c.avgHr} lpm` : ''}</div>
            ))}
          </div>
        ) : (
          <SlotCard key={ps.slotKey} ps={ps} day={day} logged={(session?.sets ?? []).filter((s) => s.slotKey === ps.slotKey)} />
        ),
      )}

      {strength.length > 0 && (
        <div className="card">
          <label className="field">Nota de la sesión
            <textarea value={session?.sessionNote ?? ''} onChange={(e) => st.setSessionMeta(day, { sessionNote: e.target.value })} />
          </label>
          <button
            className="primary block"
            style={{ marginTop: 8 }}
            disabled={!session?.sets.length}
            onClick={async () => {
              const n = await st.closeSession(day);
              st.notify(n ? `Sesión cerrada · ${n} recomendación(es) en Revisión` : 'Sesión cerrada');
              if (n) goTo('review');
            }}
          >
            {session?.closed ? 'Sesión cerrada · volver a evaluar' : 'Cerrar sesión'}
          </button>
        </div>
      )}

      {cardio && <CardioSession kind={cardio} onClose={() => setCardio(null)} />}
    </>
  );
}
