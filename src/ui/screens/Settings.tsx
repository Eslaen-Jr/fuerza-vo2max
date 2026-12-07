import { useState } from 'react';
import { todayISO } from '../../db';
import { zones } from '../../engine/cardio';
import { computeTM, fmtKg, fmtNum } from '../../engine/math';
import { currentBbbPct } from '../../engine/method';
import { RULE_NAMES } from '../../engine/rules';
import { LIFTS, LIFT_NAMES, ROLES, ROLE_INFO, type ApplyMode, type Exercise, type Method, type Profile } from '../../engine/types';
import { FACTORY_METHODS } from '../../methods';
import { activeProgram, useApp } from '../../state/store';
import { download, Field, Modal, NumInput, readFile } from '../components/common';
import ExerciseForm from '../components/ExerciseForm';
import TemplateEditor from '../components/TemplateEditor';

export default function Settings() {
  const [section, setSection] = useState<'perfil' | 'rm' | 'metodo' | 'biblioteca' | 'cardio' | 'respaldo'>('perfil');
  const tabs = [['perfil', 'Perfil'], ['rm', 'RM y TM'], ['metodo', 'Método'], ['biblioteca', 'Biblioteca'], ['cardio', 'Cardio'], ['respaldo', 'Respaldo']] as const;
  return (
    <>
      <h1>Ajustes</h1>
      <div className="chips">
        {tabs.map(([k, l]) => <button key={k} className={`chip ${section === k ? 'on' : ''}`} onClick={() => setSection(k)}>{l}</button>)}
      </div>
      {section === 'perfil' && <ProfileSection />}
      {section === 'rm' && <RmSection />}
      {section === 'metodo' && <MethodSection />}
      {section === 'biblioteca' && <LibrarySection />}
      {section === 'cardio' && <CardioSection />}
      {section === 'respaldo' && <BackupSection />}
    </>
  );
}

function ProfileSection() {
  const st = useApp();
  const p = st.profile!;
  const up = (patch: Partial<Profile>) => st.updateProfile(patch);
  const z = zones(p);
  return (
    <div className="card stack">
      <div className="grid2">
        <Field label="Edad"><NumInput value={p.age} onChange={(v) => v && v >= 10 && up({ age: v })} /></Field>
        <Field label="Peso corporal (kg)"><NumInput value={p.bodyWeightKg} onChange={(v) => v && v > 20 && up({ bodyWeightKg: v })} /></Field>
        <Field label="FCmáx medida (vacío = Tanaka)"><NumInput value={p.hrMaxMeasured} onChange={(v) => up({ hrMaxMeasured: v && v > 100 ? v : undefined })} /></Field>
        <Field label="Redondeo de carga (kg)">
          <select value={p.roundingKg} onChange={(e) => up({ roundingKg: Number(e.target.value) })}>
            {[0.5, 1, 1.25, 2, 2.5, 5].map((x) => <option key={x} value={x}>{fmtKg(x)}</option>)}
          </select>
        </Field>
        <Field label="TM (% del RM)"><NumInput value={Math.round(p.tmPct * 100)} onChange={(v) => v && v >= 50 && v <= 100 && up({ tmPct: v / 100 })} /></Field>
        <Field label="Tema">
          <select value={p.theme} onChange={(e) => up({ theme: e.target.value as Profile['theme'] })}>
            <option value="auto">Automático</option><option value="light">Claro</option><option value="dark">Oscuro</option>
          </select>
        </Field>
      </div>
      <Field label="Recomendaciones del motor">
        <select value={p.applyMode} onChange={(e) => up({ applyMode: e.target.value as ApplyMode })}>
          <option value="confirm">Siempre con confirmación</option>
          <option value="auto_factors">Aplicar solo los factores f sin preguntar</option>
          <option value="off">Nunca (desactivadas)</option>
        </select>
      </Field>
      <div className="info small">
        FCmáx {z.max} lpm ({p.hrMaxMeasured ? 'medida' : 'Tanaka: 208 − 0,7 × edad'}) · Zona 2: {z.z2[0]}–{z.z2[1]} lpm · 4×4: {z.work[0]}–{z.work[1]} lpm
      </div>
    </div>
  );
}

function RmSection() {
  const st = useApp();
  const p = st.profile!;
  return (
    <>
      {LIFTS.map((l) => {
        const L = st.lifts[l];
        return (
          <div key={l} className="card">
            <div className="row spread"><h3 style={{ margin: 0 }}>{LIFT_NAMES[l]}</h3><span className="tiny muted">RM ÷ peso: {fmtNum(L.rmKg / p.bodyWeightKg, 2)}×</span></div>
            <div className="grid2">
              <Field label="RM (kg)"><NumInput value={L.rmKg} onChange={(v) => v && v > 0 && st.setRm(l, v)} /></Field>
              <Field label={`TM (kg)${L.tmOverride ? ' · fijado a mano' : ''}`}>
                <NumInput value={L.tmKg} onChange={(v) => v && v > 0 && v !== L.tmKg && st.setTm(l, v)} />
              </Field>
            </div>
            <p className="tiny muted">Calculado: {fmtKg(L.rmKg)} × {fmtNum(p.tmPct, 2)} = {fmtKg(L.rmKg * p.tmPct)} → {fmtKg(computeTM(L.rmKg, p.tmPct, p.roundingKg))} kg</p>
            {L.tmOverride && <button className="sm" onClick={() => st.setTm(l, null)}>Volver al TM calculado</button>}
          </div>
        );
      })}
      <p className="small muted">Cambiar un RM recalcula las cargas futuras; las series ya registradas conservan su carga planificada.</p>
    </>
  );
}

function MethodSection() {
  const st = useApp();
  const p = activeProgram(st);
  const [wizard, setWizard] = useState(false);
  const [editor, setEditor] = useState(false);
  const archived = st.programs.filter((x) => x.status === 'archived');
  if (!p) return <button className="primary block" onClick={() => setWizard(true)}>Elegir método</button>;
  const m = p.method;
  const bbb = currentBbbPct(m, p);
  return (
    <>
      <div className="card">
        <h2>{m.name}</h2>
        <div className="row tiny" style={{ gap: 6 }}>
          <span className={`badge ${m.variant === 'original' ? 'warn' : m.variant === 'custom' ? 'accent' : ''}`}>{m.variant === 'original' ? 'original' : m.variant === 'custom' ? 'propio' : 'adaptado'}</span>
          <span className="badge">ciclo de {m.cycleWeeks} semanas</span>
          {m.testWeek.enabled && <span className="badge">test cada {m.testWeek.everyCycles} ciclo(s)</span>}
          {p.keepCardio && <span className="badge">con cardio del adaptado</span>}
        </div>
        <p className="small" style={{ marginTop: 6 }}>Ciclo {p.cycle} · semana {p.week === 0 ? 'de test inicial' : p.week}. Iniciado el {p.startedAt.slice(0, 10)}.</p>
        <p className="tiny muted">Reglas: {m.rules.map((r) => RULE_NAMES[r] ?? r).join(' · ')}</p>
        {bbb != null && <p className="small">BBB actual: {fmtNum(bbb * 100, 0)} % del TM</p>}
        {m.bbb?.allowedRange && (
          <Field label={`Porcentaje BBB fijo (${fmtNum(m.bbb.allowedRange[0] * 100, 0)}–${fmtNum(m.bbb.allowedRange[1] * 100, 0)} %)`}>
            <input type="range" min={m.bbb.allowedRange[0]} max={m.bbb.allowedRange[1]} step={0.05} value={bbb ?? 0.5} onChange={(e) => st.setBbbPct(Number(e.target.value))} />
          </Field>
        )}
        <div className="stack" style={{ marginTop: 8 }}>
          <button className="primary" onClick={() => setWizard(true)}>Cambiar de método</button>
          <button onClick={() => setEditor(true)}>{m.variant === 'original' ? 'Ver plantilla (solo lectura)' : 'Editar plantilla'}</button>
          <div className="row">
            <button className="grow" onClick={async () => {
              const name = window.prompt('Nombre del método duplicado:', `${m.name} (variante)`);
              if (!name) return;
              await st.duplicateMethod(m, name, window.confirm('¿Usar la copia en el programa actual? (Aceptar = sí; Cancelar = solo guardarla en la biblioteca)'));
              st.notify('Método duplicado');
            }}>Duplicar</button>
            <button className="grow" disabled={m.variant === 'original'} onClick={() => window.confirm('¿Restaurar los valores de fábrica de la copia del método? Se puede deshacer.') && st.restoreFactory()}>Restaurar fábrica</button>
          </div>
          <button disabled={!p.edits.length} onClick={() => st.undoEdit()}>
            Deshacer última edición{p.edits.length ? ` (${p.edits[p.edits.length - 1].description}, ${p.edits[p.edits.length - 1].date.slice(0, 10)})` : ''}
          </button>
        </div>
      </div>
      {st.customMethods.length > 0 && (
        <div className="card">
          <h3>Métodos propios</h3>
          {st.customMethods.map((c) => (
            <div key={c.id} className="row spread"><span>{c.name}</span>
              <button className="sm danger" onClick={() => window.confirm(`¿Borrar "${c.name}" de la biblioteca de métodos?`) && st.deleteCustomMethod(c.id)}>Borrar</button></div>
          ))}
        </div>
      )}
      {archived.length > 0 && (
        <details className="card">
          <summary>Programas archivados ({archived.length})</summary>
          <ul className="small">{archived.map((a) => <li key={a.id}>{a.method.name} · hasta ciclo {a.cycle}, semana {a.week} · {a.startedAt.slice(0, 10)}</li>)}</ul>
        </details>
      )}
      {wizard && <MethodWizard onClose={() => setWizard(false)} />}
      {editor && <TemplateEditor onClose={() => setEditor(false)} />}
    </>
  );
}

function MethodWizard({ onClose }: { onClose: () => void }) {
  const st = useApp();
  const all: Method[] = [...FACTORY_METHODS, ...st.customMethods];
  const [id, setId] = useState(all[0].id);
  const [week, setWeek] = useState(1);
  const [introTest, setIntroTest] = useState(false);
  const [keepCardio, setKeepCardio] = useState(true);
  const m = all.find((x) => x.id === id)!;
  return (
    <Modal title="Cambiar de método" onClose={onClose}>
      <p className="small muted">Se conservan RM, TM, factores f y todos los registros. El programa actual se archiva.</p>
      <Field label="Método">
        <select value={id} onChange={(e) => { setId(e.target.value); setWeek(1); }}>
          <optgroup label="Adaptados">{FACTORY_METHODS.filter((x) => x.variant === 'adapted').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
          <optgroup label="Originales">{FACTORY_METHODS.filter((x) => x.variant === 'original').map((x) => <option key={x.id} value={x.id}>{x.name} · original</option>)}</optgroup>
          {st.customMethods.length > 0 && <optgroup label="Propios">{st.customMethods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
        </select>
      </Field>
      <Field label="Semana de inicio">
        <select value={week} onChange={(e) => setWeek(Number(e.target.value))}>
          {m.weeks.map((w) => <option key={w.w} value={w.w}>Semana {w.w}{w.label ? ` · ${w.label}` : ''}</option>)}
        </select>
      </Field>
      <label className="check"><input type="checkbox" checked={introTest} onChange={(e) => setIntroTest(e.target.checked)} /> Hacer antes una semana de test intermedia</label>
      {m.variant === 'original' && (
        <>
          <div className="note">Este método no contempla 4×4 ni zona 2.</div>
          <label className="check"><input type="checkbox" checked={keepCardio} onChange={(e) => setKeepCardio(e.target.checked)} /> Conservar la plantilla de cardio del método adaptado</label>
        </>
      )}
      <button className="primary block" onClick={async () => {
        await st.changeMethod(m, week, introTest, keepCardio);
        st.notify(`Método activo: ${m.name}`);
        onClose();
      }}>Empezar {m.name}</button>
    </Modal>
  );
}

function LibrarySection() {
  const st = useApp();
  const [edit, setEdit] = useState<Exercise | null | 'new'>(null);
  const [q, setQ] = useState('');
  const list = Object.values(st.exercises).filter((e) => e.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="row nowrap">
        <input className="grow" placeholder="Buscar ejercicio" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="primary" onClick={() => setEdit('new')}>+ Nuevo</button>
      </div>
      {ROLES.map((r) => {
        const items = list.filter((e) => e.role === r).sort((a, b) => a.name.localeCompare(b.name));
        if (!items.length) return null;
        return (
          <div key={r} className="card">
            <h3>{r} · {ROLE_INFO[r].name}</h3>
            {items.map((e) => (
              <div key={e.id} className="row spread" style={{ borderTop: '1px solid var(--border)', padding: '4px 0' }}>
                <div className="grow">
                  <div>{e.name} {e.custom && <span className="badge accent">propio</span>} {e.status === 'stalled' && <span className="badge warn">estancado</span>} {e.status === 'pain' && <span className="badge danger">dolor</span>}</div>
                  <div className="tiny muted">
                    {e.free ? 'peso a criterio' : `${LIFT_NAMES[e.ref!]} × f ${fmtNum(e.factor, 3)}`}
                    {e.defaults ? ` · ${e.defaults.sets}×${e.defaults.reps[0]}-${e.defaults.reps[1]}${e.defaults.rir != null ? ` @RIR ${e.defaults.rir}` : ''}` : ''}
                  </div>
                </div>
                <button className="sm" onClick={() => setEdit(e)}>Editar</button>
              </div>
            ))}
          </div>
        );
      })}
      {edit && (
        <Modal title={edit === 'new' ? 'Nuevo ejercicio' : `Editar ${edit.name}`} onClose={() => setEdit(null)}>
          <ExerciseForm initial={edit === 'new' ? undefined : edit} onCancel={() => setEdit(null)} onSaved={() => { setEdit(null); st.notify('Ejercicio guardado'); }} />
          {edit !== 'new' && (
            <div className="row" style={{ marginTop: 10 }}>
              {edit.role !== 'P' && <button onClick={() => { st.markPain(edit.id); setEdit(null); }}>{edit.status === 'pain' ? 'Quitar marca de dolor' : 'Marcar dolor'}</button>}
              {edit.status === 'stalled' && <button onClick={() => { st.saveExercise({ ...edit, status: 'ok' }); setEdit(null); }}>Quitar estancado</button>}
              {edit.custom && <button className="danger" onClick={async () => { if (window.confirm('¿Borrar este ejercicio propio?')) { await st.deleteExercise(edit.id); setEdit(null); } }}>Borrar</button>}
            </div>
          )}
          {edit !== 'new' && edit.factorHistory.length > 0 && (
            <details><summary>Historial del factor f</summary>
              <ul className="small">{edit.factorHistory.map((h, i) => <li key={i}>{h.date}: f {fmtNum(h.f, 3)} — {h.reason}</li>)}</ul>
            </details>
          )}
        </Modal>
      )}
    </>
  );
}

function CardioSection() {
  const st = useApp();
  const p = st.profile!;
  const c = p.cardio;
  const setC = (fn: (x: typeof c) => void) => { const n = structuredClone(c); fn(n); st.updateProfile({ cardio: n }); };
  const cats = p.cooperCategories;
  return (
    <>
      <div className="card stack">
        <h3>4×4</h3>
        <div className="grid2">
          <Field label="Calentamiento (min)"><NumInput value={c.vo2_4x4.warmupMin} onChange={(v) => v != null && setC((x) => { x.vo2_4x4.warmupMin = v; })} /></Field>
          <Field label="Rondas"><NumInput value={c.vo2_4x4.rounds} onChange={(v) => v && setC((x) => { x.vo2_4x4.rounds = v; })} /></Field>
          <Field label="Trabajo (min)"><NumInput value={c.vo2_4x4.workMin} onChange={(v) => v && setC((x) => { x.vo2_4x4.workMin = v; })} /></Field>
          <Field label="Recuperación (min)"><NumInput value={c.vo2_4x4.recoveryMin} onChange={(v) => v != null && setC((x) => { x.vo2_4x4.recoveryMin = v; })} /></Field>
          <Field label="Enfriamiento (min)"><NumInput value={c.vo2_4x4.cooldownMin} onChange={(v) => v != null && setC((x) => { x.vo2_4x4.cooldownMin = v; })} /></Field>
          <Field label="Potencia objetivo (W)"><NumInput value={p.vo2TargetPowerW} onChange={(v) => st.updateProfile({ vo2TargetPowerW: v })} /></Field>
        </div>
        <h3>Zona 2</h3>
        <div className="grid2">
          <Field label="Duración objetivo (min)"><NumInput value={p.z2TargetMin} onChange={(v) => v && st.updateProfile({ z2TargetMin: v })} /></Field>
          <Field label="Máximo (min)"><NumInput value={c.zone2.maxMin} onChange={(v) => v && setC((x) => { x.zone2.maxMin = v; })} /></Field>
        </div>
        <label className="check">
          <input type="checkbox" checked={c.deloadRule.enabled} onChange={(e) => setC((x) => { x.deloadRule.enabled = e.target.checked; })} />
          En descarga, cambiar el 4×4 del sábado por zona 2
        </label>
      </div>
      <div className="card">
        <h3>Categorías del test de Cooper (ml/kg/min)</h3>
        <p className="tiny muted">Valores aproximados para hombres de 20 a 29 años.</p>
        <div className="grid2">
          <Field label="Promedio desde"><NumInput value={cats.belowAverage} onChange={(v) => v && st.updateProfile({ cooperCategories: { ...cats, belowAverage: v } })} /></Field>
          <Field label="Bueno desde"><NumInput value={cats.average} onChange={(v) => v && st.updateProfile({ cooperCategories: { ...cats, average: v } })} /></Field>
          <Field label="Excelente desde"><NumInput value={cats.good} onChange={(v) => v && st.updateProfile({ cooperCategories: { ...cats, good: v } })} /></Field>
          <Field label="Superior desde"><NumInput value={cats.excellent} onChange={(v) => v && st.updateProfile({ cooperCategories: { ...cats, excellent: v } })} /></Field>
        </div>
      </div>
    </>
  );
}

function BackupSection() {
  const st = useApp();
  const [pending, setPending] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const doExport = async () => download(`fuerza-vo2max-${todayISO()}.json`, await st.exportJSON());
  return (
    <>
      <div className="card stack">
        <h3>Respaldo</h3>
        <p className="small muted">Los datos viven en este dispositivo (IndexedDB). Exporta un respaldo con regularidad.</p>
        <button className="primary" onClick={doExport}>Exportar respaldo (JSON)</button>
        <label className="btn" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          Importar respaldo…
          <input type="file" accept=".json,application/json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setErr('');
            setPending(await readFile(f));
          }} />
        </label>
        {err && <div className="error">{err}</div>}
      </div>
      <div className="card">
        <h3>Borrar todo</h3>
        <button className="danger" onClick={async () => {
          if (!window.confirm('Esto borra todos los datos de la app en este dispositivo y no se puede deshacer. ¿Exportar antes un respaldo?')) {
            if (!window.confirm('¿Borrar todo SIN exportar?')) return;
          } else {
            await doExport();
            if (!window.confirm('Respaldo descargado. ¿Borrar todo ahora?')) return;
          }
          await st.resetAll();
        }}>Borrar todos los datos</button>
      </div>
      {pending && (
        <Modal title="Importar respaldo" onClose={() => setPending(null)}>
          <p>El respaldo se validará antes de tocar nada. Recomendado: exporta primero el estado actual.</p>
          <div className="stack">
            <button onClick={doExport}>Exportar estado actual primero</button>
            <button className="primary" onClick={async () => {
              try { await st.importJSON(pending, 'replace'); setPending(null); st.notify('Respaldo importado (reemplazo)'); } catch (e) { setErr((e as Error).message); setPending(null); }
            }}>Reemplazar todo</button>
            <button onClick={async () => {
              try { await st.importJSON(pending, 'merge'); setPending(null); st.notify('Respaldo fusionado'); } catch (e) { setErr((e as Error).message); setPending(null); }
            }}>Fusionar con lo actual</button>
            <button className="ghost" onClick={() => setPending(null)}>Cancelar</button>
          </div>
        </Modal>
      )}
    </>
  );
}
