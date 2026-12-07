import { useMemo, useState } from 'react';
import { parseSlot } from '../../engine/parse';
import { DAYS, DAY_NAMES, LIFTS, LIFT_NAMES, type Method } from '../../engine/types';
import { activeProgram, useApp } from '../../state/store';
import { Modal } from './common';

const splitSets = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

export default function TemplateEditor({ onClose }: { onClose: () => void }) {
  const st = useApp();
  const p = activeProgram(st)!;
  const [draft, setDraft] = useState<Method>(() => structuredClone(p.method));
  const [errors, setErrors] = useState<string[]>([]);
  const [tab, setTab] = useState<'days' | 'weeks'>('days');
  const [desc, setDesc] = useState('');
  const readOnly = p.method.variant === 'original';
  const exercises = useMemo(() => Object.values(st.exercises).sort((a, b) => a.name.localeCompare(b.name)), [st.exercises]);

  const up = (fn: (m: Method) => void) => { const m = structuredClone(draft); fn(m); setDraft(m); };
  const slotName = (s: string) => {
    try {
      const sl = parseSlot(s);
      if (sl.type === 'main') return `Principal · ${LIFT_NAMES[sl.lift]}`;
      if (sl.type === 'cardio') return sl.kind === 'vo2_4x4' ? 'Cardio 4×4' : 'Cardio zona 2';
      return `${sl.type === 'tier' ? 'Nivel' : sl.type === 'supp' ? 'Suplementario' : 'Accesorio'} · ${st.exercises[sl.exerciseId]?.name ?? `¿${sl.exerciseId}?`}`;
    } catch (e) {
      return `⚠ ${(e as Error).message}`;
    }
  };

  return (
    <Modal title="Editar plantilla" onClose={onClose}>
      {readOnly && (
        <div className="note">
          Este es un método original y es de solo lectura.
          <button className="sm" style={{ marginLeft: 8 }} onClick={async () => {
            await st.duplicateMethod(p.method, `${p.method.name} (copia)`, true);
            onClose();
            st.notify('Duplicado como método propio: ya puedes editarlo');
          }}>Duplicar y editar</button>
        </div>
      )}
      <p className="small muted">Los cambios afectan a la copia del método y solo a sesiones futuras. Cada edición se puede deshacer.</p>
      <div className="chips">
        <button className={`chip ${tab === 'days' ? 'on' : ''}`} onClick={() => setTab('days')}>Días y slots</button>
        <button className={`chip ${tab === 'weeks' ? 'on' : ''}`} onClick={() => setTab('weeks')}>Semanas y series</button>
      </div>

      {tab === 'days' && DAYS.map((d) => {
        const day = draft.days.find((x) => x.day === d);
        return (
          <div key={d} className="card">
            <div className="row spread">
              <h3 style={{ margin: 0 }}>{DAY_NAMES[d]}</h3>
              {!day && !readOnly && <button className="sm" onClick={() => up((m) => { m.days.push({ day: d, slots: [] }); m.days.sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day)); })}>+ Día</button>}
              {day && !readOnly && day.slots.length === 0 && <button className="sm danger" onClick={() => up((m) => { m.days = m.days.filter((x) => x.day !== d); })}>Quitar día</button>}
            </div>
            {day?.slots.map((s, i) => (
              <div key={i} style={{ borderTop: '1px solid var(--border)', padding: '6px 0' }}>
                <div className="small">{slotName(s)}</div>
                <div className="row nowrap">
                  <input className="grow mono" value={s} disabled={readOnly} aria-label="Slot"
                    onChange={(e) => up((m) => { m.days.find((x) => x.day === d)!.slots[i] = e.target.value.trim(); })} />
                  {!readOnly && (
                    <>
                      <button className="sm" aria-label="Subir" disabled={i === 0} onClick={() => up((m) => { const a = m.days.find((x) => x.day === d)!.slots; [a[i - 1], a[i]] = [a[i], a[i - 1]]; })}>↑</button>
                      <button className="sm" aria-label="Bajar" disabled={i === day.slots.length - 1} onClick={() => up((m) => { const a = m.days.find((x) => x.day === d)!.slots; [a[i + 1], a[i]] = [a[i], a[i + 1]]; })}>↓</button>
                      <button className="sm danger" aria-label="Quitar" onClick={() => up((m) => { m.days.find((x) => x.day === d)!.slots.splice(i, 1); })}>✕</button>
                    </>
                  )}
                </div>
              </div>
            ))}
            {day && !readOnly && <AddSlot exercises={exercises} tierKeys={tierKeys(draft)} onAdd={(s) => up((m) => { m.days.find((x) => x.day === d)!.slots.push(s); })} />}
          </div>
        );
      })}

      {tab === 'weeks' && (
        <>
          <p className="tiny muted">Formato: 4x5@0.87 · 1x3+@1.00 (AMRAP) · 1x6@0.89rir2 · 3x(1+1+1)@1.00c20. Varias series separadas por coma. Porcentajes entre 0,3 y 1,15.</p>
          {draft.tiers && Object.keys(draft.tiers).length > 0 && (
            <div className="card">
              <h3>Niveles constantes</h3>
              {Object.entries(draft.tiers).map(([k, arr]) => (
                <label key={k} className="field">{k}
                  <input className="mono" disabled={readOnly} defaultValue={arr.join(', ')} onBlur={(e) => up((m) => { m.tiers![k] = splitSets(e.target.value); })} />
                </label>
              ))}
            </div>
          )}
          {draft.weeks.map((w, wi) => (
            <div key={w.w} className="card">
              <div className="row spread">
                <h3 style={{ margin: 0 }}>Semana {w.w}</h3>
                <input style={{ maxWidth: 180 }} disabled={readOnly} value={w.label ?? ''} placeholder="Etiqueta" onChange={(e) => up((m) => { m.weeks[wi].label = e.target.value; })} />
              </div>
              {(['all', ...LIFTS] as const).filter((k) => w.main[k] || (k !== 'all' && !w.main.all) || (k === 'all' && w.main.all)).map((k) => (
                <label key={k} className="field">{k === 'all' ? 'Principal (todos)' : LIFT_NAMES[k]}
                  <input className="mono" disabled={readOnly} defaultValue={(w.main[k] ?? []).join(', ')} onBlur={(e) => up((m) => {
                    const v = splitSets(e.target.value);
                    if (v.length) m.weeks[wi].main[k] = v; else delete m.weeks[wi].main[k];
                  })} />
                </label>
              ))}
              {Object.entries(w.tiers ?? {}).map(([k, arr]) => (
                <label key={k} className="field">Nivel {k}
                  <input className="mono" disabled={readOnly} defaultValue={arr.join(', ')} onBlur={(e) => up((m) => {
                    const v = splitSets(e.target.value);
                    if (v.length) m.weeks[wi].tiers![k] = v; else delete m.weeks[wi].tiers![k];
                  })} />
                </label>
              ))}
              {w.gaps?.length ? <p className="tiny muted">Huecos en la fuente: {w.gaps.join(', ')}. Añade series para completarlos.</p> : null}
              {!readOnly && (
                <div className="row" style={{ marginTop: 6 }}>
                  <button className="sm" onClick={() => {
                    const k = window.prompt('Clave del nivel (por ejemplo t2, v, press_vol):');
                    if (k) up((m) => { m.weeks[wi].tiers = { ...m.weeks[wi].tiers, [k.trim()]: ['3x8@0.70'] }; });
                  }}>+ Nivel</button>
                  <label className="check small"><input type="checkbox" checked={!!w.noSupp} onChange={(e) => up((m) => { m.weeks[wi].noSupp = e.target.checked || undefined; })} /> sin suplementario</label>
                  <label className="check small"><input type="checkbox" checked={!!w.halveAccessories} onChange={(e) => up((m) => { m.weeks[wi].halveAccessories = e.target.checked || undefined; })} /> accesorios a la mitad</label>
                </div>
              )}
            </div>
          ))}
        </>
      )}

      {errors.length > 0 && <div className="error"><b>No se guardó:</b><ul>{errors.slice(0, 12).map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
      {!readOnly && (
        <div className="stack" style={{ marginTop: 10 }}>
          <input placeholder="Descripción del cambio (opcional)" value={desc} onChange={(e) => setDesc(e.target.value)} />
          <button className="primary block" onClick={async () => {
            const errs = await st.editMethod(draft, desc || 'Edición de la plantilla');
            setErrors(errs);
            if (!errs.length) { st.notify('Plantilla guardada'); onClose(); }
          }}>Guardar cambios</button>
        </div>
      )}
    </Modal>
  );
}

function tierKeys(m: Method): string[] {
  const s = new Set<string>(Object.keys(m.tiers ?? {}));
  m.weeks.forEach((w) => Object.keys(w.tiers ?? {}).forEach((k) => s.add(k)));
  return [...s];
}

function AddSlot({ exercises, tierKeys, onAdd }: { exercises: { id: string; name: string; role: string }[]; tierKeys: string[]; onAdd: (s: string) => void }) {
  const [type, setType] = useState<'main' | 'tier' | 'supp' | 'acc' | 'cardio'>('acc');
  const [lift, setLift] = useState('squat');
  const [ex, setEx] = useState(exercises[0]?.id ?? '');
  const [key, setKey] = useState(tierKeys[0] ?? 't2');
  const [detail, setDetail] = useState('3x8-12@rir2');
  const [cardio, setCardio] = useState('zone2');
  const slot =
    type === 'main' ? `main:${lift}` :
    type === 'tier' ? `tier:${ex}:${key}` :
    type === 'supp' ? `supp:${ex}:${lift}:${detail.replace(/@.*/, '').split('-')[0] || '5x10'}` :
    type === 'acc' ? `acc:${ex}${detail ? `:${detail}` : ''}` : `cardio:${cardio}`;
  return (
    <details style={{ marginTop: 6 }}>
      <summary className="small">+ Añadir slot</summary>
      <div className="grid2">
        <select value={type} onChange={(e) => setType(e.target.value as typeof type)} aria-label="Tipo de slot">
          <option value="main">Principal</option><option value="tier">Nivel (variante)</option><option value="supp">Suplementario</option><option value="acc">Accesorio</option><option value="cardio">Cardio</option>
        </select>
        {(type === 'main' || type === 'supp') && (
          <select value={lift} onChange={(e) => setLift(e.target.value)} aria-label="Levantamiento">{LIFTS.map((l) => <option key={l} value={l}>{LIFT_NAMES[l]}</option>)}</select>
        )}
        {(type === 'tier' || type === 'supp' || type === 'acc') && (
          <select value={ex} onChange={(e) => setEx(e.target.value)} aria-label="Ejercicio">{exercises.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.role})</option>)}</select>
        )}
        {type === 'tier' && <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="clave" list="tierkeys" aria-label="Clave del nivel" />}
        {(type === 'acc' || type === 'supp') && <input value={detail} onChange={(e) => setDetail(e.target.value)} placeholder={type === 'acc' ? '3x8-12@rir2' : '5x10'} aria-label="Detalle" />}
        {type === 'cardio' && <select value={cardio} onChange={(e) => setCardio(e.target.value)} aria-label="Cardio"><option value="zone2">Zona 2</option><option value="vo2_4x4">4×4</option></select>}
      </div>
      <datalist id="tierkeys">{tierKeys.map((k) => <option key={k} value={k} />)}</datalist>
      <div className="row" style={{ marginTop: 6 }}>
        <code className="small grow">{slot}</code>
        <button className="sm primary" onClick={() => onAdd(slot)}>Añadir</button>
      </div>
    </details>
  );
}

