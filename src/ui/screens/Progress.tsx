import { useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { todayISO } from '../../db';
import { avgPower, cooperToCsv, powerDrop } from '../../engine/cardio';
import { cooperCategory, cooperVo2, e1rmWithRir, fmtKg, fmtNum } from '../../engine/math';
import { LIFTS, LIFT_NAMES } from '../../engine/types';
import { useApp } from '../../state/store';
import { download, Field, NumInput, readFile } from '../components/common';
import CardioSession from '../components/CardioSession';

const COLORS = ['#0284c7', '#ea580c', '#16a34a', '#9333ea'];

function Chart({ data, keys, unit }: { data: Record<string, unknown>[]; keys: string[]; unit?: string }) {
  if (data.length < 1) return <p className="muted small">Sin datos todavía.</p>;
  return (
    <div style={{ width: '100%', height: 220 }}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis dataKey="date" tick={{ fontSize: 10, fill: 'var(--muted)' }} />
          <YAxis tick={{ fontSize: 10, fill: 'var(--muted)' }} domain={['auto', 'auto']} unit={unit} />
          <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          {keys.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
          {keys.map((k, i) => <Line key={k} type="monotone" dataKey={k} stroke={COLORS[i % COLORS.length]} strokeWidth={2} dot={{ r: 3 }} connectNulls />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function Progress() {
  const st = useApp();
  const profile = st.profile!;
  const [section, setSection] = useState<'fuerza' | 'ejercicio' | 'cardio' | 'cooper'>('fuerza');
  return (
    <>
      <h1>Progreso</h1>
      <div className="chips">
        {(['fuerza', 'ejercicio', 'cardio', 'cooper'] as const).map((s) => (
          <button key={s} className={`chip ${section === s ? 'on' : ''}`} onClick={() => setSection(s)}>
            {s === 'fuerza' ? 'TM y RM' : s === 'ejercicio' ? 'Por ejercicio' : s === 'cardio' ? 'Cardio' : 'Cooper'}
          </button>
        ))}
      </div>
      {section === 'fuerza' && <Strength />}
      {section === 'ejercicio' && <ByExercise />}
      {section === 'cardio' && <Cardio />}
      {section === 'cooper' && <Cooper cats={profile.cooperCategories} />}
    </>
  );
}

function Strength() {
  const st = useApp();
  const bw = st.profile!.bodyWeightKg;
  const tmData = useMemo(() => {
    const byDate = new Map<string, Record<string, unknown>>();
    for (const l of LIFTS) for (const h of st.lifts[l]?.history ?? []) {
      const row = byDate.get(h.date) ?? { date: h.date };
      row[LIFT_NAMES[l]] = h.tmKg;
      byDate.set(h.date, row);
    }
    return [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }, [st.lifts]);
  const amraps = st.sessions.flatMap((s) => s.sets.filter((x) => x.amrap && x.actualKg > 0).map((x) => ({ ...x, date: s.date, cycle: s.cycle, week: s.week })))
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
  return (
    <>
      <div className="card">
        <h2>Fuerza relativa</h2>
        <table>
          <thead><tr><th>Levantamiento</th><th>RM</th><th>TM</th><th>RM ÷ peso</th></tr></thead>
          <tbody>
            {LIFTS.map((l) => (
              <tr key={l}>
                <td>{LIFT_NAMES[l]}</td><td className="mono">{fmtKg(st.lifts[l].rmKg)}</td><td className="mono">{fmtKg(st.lifts[l].tmKg)}{st.lifts[l].tmOverride ? ' *' : ''}</td>
                <td className="mono">{fmtNum(st.lifts[l].rmKg / bw, 2)}×</td>
              </tr>
            ))}
            <tr><td><b>Total</b></td><td className="mono"><b>{fmtKg(LIFTS.slice(0, 3).reduce((a, l) => a + st.lifts[l].rmKg, 0))}</b></td><td colSpan={2} className="tiny muted">sentadilla + banca + peso muerto · {fmtNum(LIFTS.slice(0, 3).reduce((a, l) => a + st.lifts[l].rmKg, 0) / bw, 2)}× peso</td></tr>
          </tbody>
        </table>
        <p className="tiny muted">Peso corporal {fmtKg(bw)} kg. * TM fijado a mano.</p>
      </div>
      <div className="card"><h2>Evolución del TM</h2><Chart data={tmData} keys={LIFTS.map((l) => LIFT_NAMES[l])} /></div>
      <div className="card">
        <h2>RM estimado de cada AMRAP</h2>
        {amraps.length === 0 ? <p className="muted small">Aún no hay AMRAP registradas.</p> : (
          <table>
            <thead><tr><th>Fecha</th><th>Ejercicio</th><th>Serie</th><th>RM est.</th></tr></thead>
            <tbody>{amraps.map((a, i) => (
              <tr key={i}><td>{a.date}</td><td>{st.exercises[a.exerciseId]?.name ?? a.exerciseId}</td><td className="mono">{fmtKg(a.actualKg)}×{a.reps}{a.rir ? ` @${a.rir}` : ''}</td><td className="mono">{fmtKg(e1rmWithRir(a.actualKg, a.reps, a.rir))}</td></tr>
            ))}</tbody>
          </table>
        )}
      </div>
      <details className="card">
        <summary>Historial de cambios de TM</summary>
        {LIFTS.map((l) => (
          <div key={l}>
            <h3>{LIFT_NAMES[l]}</h3>
            <ul className="small">{[...st.lifts[l].history].reverse().map((h, i) => <li key={i}>{h.date}: RM {fmtKg(h.rmKg)} · TM {fmtKg(h.tmKg)} — <span className="muted">{h.reason}</span></li>)}</ul>
          </div>
        ))}
      </details>
    </>
  );
}

function ByExercise() {
  const st = useApp();
  const used = useMemo(() => {
    const ids = new Set(st.sessions.flatMap((s) => s.sets.map((x) => x.exerciseId)));
    return Object.values(st.exercises).filter((e) => ids.has(e.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [st.sessions, st.exercises]);
  const [id, setId] = useState(used[0]?.id ?? 'squat');
  const rows = st.sessions.filter((s) => s.sets.some((x) => x.exerciseId === id)).sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => {
      const sets = s.sets.filter((x) => x.exerciseId === id);
      const top = Math.max(...sets.map((x) => x.actualKg));
      const best = Math.max(...sets.map((x) => e1rmWithRir(x.actualKg, x.reps, x.rir)));
      return { date: s.date, s, sets, 'Peso máx.': top, 'RM est.': Math.round(best * 10) / 10, vol: sets.reduce((a, x) => a + x.actualKg * x.reps, 0) };
    });
  const ex = st.exercises[id];
  return (
    <>
      <div className="card">
        <select value={id} onChange={(e) => setId(e.target.value)} aria-label="Ejercicio">
          {used.length === 0 && <option value="squat">Sin registros</option>}
          {used.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        {ex && ex.role === 'V' && <p className="small muted">Factor f actual {fmtNum(ex.factor, 3)}{ex.factorHistory.length ? ` · ${ex.factorHistory.length} ajuste(s)` : ''}</p>}
        {ex?.nextLoadKg != null && <p className="small">Próxima carga propuesta: <b>{fmtKg(ex.nextLoadKg)} kg</b></p>}
        <Chart data={rows} keys={['Peso máx.', 'RM est.']} />
      </div>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Fecha</th><th>Series</th><th>Vol.</th></tr></thead>
          <tbody>
            {[...rows].reverse().map((r) => (
              <tr key={r.s.id}>
                <td>{r.date}<div className="tiny muted">C{r.s.cycle} S{r.s.week}</div></td>
                <td className="mono small">{r.sets.map((x, i) => <div key={i}>{fmtKg(x.actualKg)}×{x.reps}{x.rir != null ? ` @${x.rir}` : ''}{x.amrap ? ' (AMRAP)' : ''}{x.note ? ` · ${x.note}` : ''}</div>)}</td>
                <td className="mono">{fmtKg(r.vol)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Cardio() {
  const st = useApp();
  const [edit, setEdit] = useState<string | null>(null);
  const [add, setAdd] = useState(false);
  const vo2 = st.cardio.filter((c) => c.kind === 'vo2_4x4');
  const z2 = st.cardio.filter((c) => c.kind === 'zone2');
  const vo2Data = vo2.map((c) => {
    const row: Record<string, unknown> = { date: c.date.slice(5), 'Potencia media': avgPower(c) ?? undefined };
    c.rounds?.forEach((r, i) => { row[`R${i + 1} FC`] = r.avgHr || undefined; });
    return row;
  });
  const last = vo2[vo2.length - 1];
  const editing = st.cardio.find((c) => c.id === edit);
  return (
    <>
      <button className="block" onClick={() => setAdd(true)}>+ Registrar sesión a mano</button>
      <div className="card">
        <h2>4×4</h2>
        <Chart data={vo2Data} keys={['Potencia media']} unit="W" />
        {last?.rounds?.length ? (
          <>
            <h3>Última sesión ({last.date})</h3>
            <table>
              <thead><tr><th>Ronda</th><th>FC media</th><th>Potencia</th></tr></thead>
              <tbody>{last.rounds.map((r, i) => <tr key={i}><td>{i + 1}</td><td>{r.avgHr || '—'}</td><td>{r.avgPowerW ?? '—'}</td></tr>)}</tbody>
            </table>
            {powerDrop(last) != null && <p className="small">Caída de potencia R1 → R{last.rounds.length}: <b>{fmtNum(powerDrop(last)! * 100, 1)} %</b></p>}
          </>
        ) : null}
      </div>
      <div className="card">
        <h2>Zona 2</h2>
        <Chart data={z2.map((c) => ({ date: c.date.slice(5), Minutos: c.durationMin, 'FC media': c.avgHr }))} keys={['Minutos', 'FC media']} />
        <p className="small muted">Duración objetivo actual: {st.profile!.z2TargetMin} min.</p>
      </div>
      <div className="card table-wrap">
        <h2>Sesiones</h2>
        <table>
          <thead><tr><th>Fecha</th><th>Tipo</th><th>Min</th><th>FC</th><th></th></tr></thead>
          <tbody>{[...st.cardio].reverse().map((c) => (
            <tr key={c.id}>
              <td>{c.date}</td><td>{c.kind === 'vo2_4x4' ? '4×4' : c.kind === 'zone2' ? 'Z2' : 'Otro'}</td><td>{c.durationMin ?? '—'}</td>
              <td>{c.avgHr ?? '—'}{c.peakHr ? ` / ${c.peakHr}` : ''}</td>
              <td className="row nowrap"><button className="sm" onClick={() => setEdit(c.id)}>Editar</button>
                <button className="sm danger" aria-label="Borrar" onClick={() => window.confirm('¿Borrar esta sesión de cardio?') && st.deleteCardio(c.id)}>✕</button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {editing && <CardioSession kind={editing.kind} existing={editing} onClose={() => setEdit(null)} />}
      {add && <CardioSession kind="other" onClose={() => setAdd(false)} />}
    </>
  );
}

function Cooper({ cats }: { cats: Parameters<typeof cooperCategory>[1] }) {
  const st = useApp();
  const [date, setDate] = useState(todayISO());
  const [dist, setDist] = useState<number | undefined>();
  const tests = st.cooper;
  const data = tests.map((t) => ({ date: t.date, VO2max: Math.round(t.vo2max * 100) / 100 }));
  return (
    <>
      <div className="card">
        <h2>Nuevo test de Cooper</h2>
        <p className="small muted">Distancia recorrida en 12 minutos. VO2max = (metros − 504,9) ÷ 44,73.</p>
        <div className="grid2">
          <Field label="Fecha"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Distancia (m)"><NumInput value={dist} onChange={setDist} /></Field>
        </div>
        {dist ? <p className="small">VO2max: <b>{fmtNum(cooperVo2(dist), 2)}</b> ml/kg/min · {cooperCategory(cooperVo2(dist), cats)}</p> : null}
        <button className="primary block" disabled={!dist || dist < 600} onClick={async () => { await st.addCooper(date, dist!); setDist(undefined); st.notify('Test guardado'); }}>Guardar test</button>
      </div>
      <div className="card"><h2>Evolución del VO2max</h2><Chart data={data} keys={['VO2max']} /></div>
      <div className="card table-wrap">
        <h2>Historial</h2>
        <table>
          <thead><tr><th>Fecha</th><th>Metros</th><th>VO2max</th><th>Δ</th><th>Categoría</th><th></th></tr></thead>
          <tbody>{[...tests].reverse().map((t) => {
            const i = tests.indexOf(t);
            const prev = i > 0 ? tests[i - 1] : undefined;
            const d = prev ? t.vo2max - prev.vo2max : undefined;
            return (
              <tr key={t.id}>
                <td>{t.date}</td><td>{t.distanceM}</td><td className="mono">{fmtNum(t.vo2max, 2)}</td>
                <td className="mono">{d == null ? '—' : `${d >= 0 ? '+' : ''}${fmtNum(d, 2)}`}</td>
                <td>{cooperCategory(t.vo2max, cats)}</td>
                <td><button className="sm danger" aria-label="Borrar" onClick={() => window.confirm('¿Borrar este test?') && st.deleteCooper(t.id)}>✕</button></td>
              </tr>
            );
          })}</tbody>
        </table>
        <p className="tiny muted">Categorías aproximadas para hombres de 20 a 29 años; edítalas en Ajustes.</p>
      </div>
      <div className="card row">
        <button onClick={() => download(`cooper-${todayISO()}.csv`, cooperToCsv(tests), 'text/csv')}>Exportar CSV</button>
        <label className="btn" style={{ display: 'inline-flex', alignItems: 'center' }}>
          Importar CSV
          <input type="file" accept=".csv,text/csv" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const n = await st.importCooperCsv(await readFile(f));
            st.notify(`${n} test(s) importado(s)`);
            e.target.value = '';
          }} />
        </label>
        <span className="tiny muted">Columnas: Fecha, Distancia</span>
      </div>
    </>
  );
}
