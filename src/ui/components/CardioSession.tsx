import { useEffect, useMemo, useRef, useState } from 'react';
import { todayISO, uid } from '../../db';
import { vo2Phases, zones } from '../../engine/cardio';
import type { CardioLog } from '../../engine/types';
import { useApp } from '../../state/store';
import { beep, buzz, Field, mmss, Modal, NumInput } from './common';

type Mode = 'timer' | 'manual';

export default function CardioSession({ kind, onClose, existing }: { kind: 'vo2_4x4' | 'zone2' | 'other'; onClose: () => void; existing?: CardioLog }) {
  const profile = useApp((s) => s.profile)!;
  const saveCardio = useApp((s) => s.saveCardio);
  const notify = useApp((s) => s.notify);
  const z = zones(profile);
  const [mode, setMode] = useState<Mode>(existing || kind === 'other' ? 'manual' : 'timer');
  const [finished, setFinished] = useState(!!existing);
  const rounds = profile.cardio.vo2_4x4.rounds;
  const [log, setLog] = useState<CardioLog>(existing ?? {
    id: uid(), date: todayISO(), kind,
    rounds: kind === 'vo2_4x4' ? Array.from({ length: rounds }, () => ({ avgHr: 0 })) : undefined,
    durationMin: kind === 'zone2' ? profile.z2TargetMin : kind === 'vo2_4x4' ? totalMin(profile.cardio.vo2_4x4) : undefined,
  });
  const title = kind === 'vo2_4x4' ? 'Intervalos 4×4' : kind === 'zone2' ? 'Zona 2' : 'Cardio';

  async function save() {
    const clean: CardioLog = {
      ...log,
      rounds: log.rounds?.filter((r) => r.avgHr > 0 || r.avgPowerW),
    };
    if (clean.rounds && !clean.rounds.length) delete clean.rounds;
    if (clean.kind === 'vo2_4x4' && clean.rounds?.length && !clean.avgHr) {
      clean.avgHr = Math.round(clean.rounds.reduce((a, b) => a + b.avgHr, 0) / clean.rounds.length);
    }
    if (clean.kind === 'vo2_4x4' && !clean.avgPowerW) {
      const p = clean.rounds?.filter((r) => r.avgPowerW);
      if (p?.length) clean.avgPowerW = Math.round(p.reduce((a, b) => a + b.avgPowerW!, 0) / p.length);
    }
    const n = await saveCardio(clean);
    notify(n ? `Sesión guardada · ${n} recomendación(es) en Revisión` : 'Sesión de cardio guardada');
    onClose();
  }

  return (
    <Modal title={title} onClose={onClose}>
      <div className="kv small" style={{ marginBottom: 8 }}>
        <span className="muted">FCmáx</span><span>{z.max} lpm {profile.hrMaxMeasured ? '(medida)' : '(Tanaka)'}</span>
        {kind === 'vo2_4x4' && <><span className="muted">Trabajo</span><span>{z.work[0]}–{z.work[1]} lpm</span><span className="muted">Recuperación</span><span>{z.recovery[0]}–{z.recovery[1]} lpm</span></>}
        {kind === 'zone2' && <><span className="muted">Zona 2</span><span>{z.z2[0]}–{z.z2[1]} lpm · objetivo {profile.z2TargetMin} min</span></>}
        {kind === 'vo2_4x4' && profile.vo2TargetPowerW && <><span className="muted">Potencia objetivo</span><span>{profile.vo2TargetPowerW} W</span></>}
      </div>
      {!existing && kind !== 'other' && (
        <div className="chips">
          <button className={`chip ${mode === 'timer' ? 'on' : ''}`} onClick={() => setMode('timer')}>Temporizador</button>
          <button className={`chip ${mode === 'manual' ? 'on' : ''}`} onClick={() => { setMode('manual'); setFinished(true); }}>Carga manual</button>
        </div>
      )}
      {mode === 'timer' && !finished && kind === 'vo2_4x4' && (
        <Vo2Timer onRoundEnd={() => undefined} onFinish={(sec) => { setLog({ ...log, durationMin: Math.round(sec / 60) }); setFinished(true); }} log={log} setLog={setLog} />
      )}
      {mode === 'timer' && !finished && kind === 'zone2' && (
        <Z2Timer target={profile.z2TargetMin} hr={z.z2} onFinish={(sec) => { setLog({ ...log, durationMin: Math.round(sec / 60) }); setFinished(true); }} />
      )}
      {(finished || mode === 'manual') && <CardioForm log={log} setLog={setLog} />}
      {(finished || mode === 'manual') && <button className="primary block" style={{ marginTop: 10 }} onClick={save}>Guardar sesión</button>}
    </Modal>
  );
}

const totalMin = (c: { warmupMin: number; rounds: number; workMin: number; recoveryMin: number; cooldownMin: number }) =>
  c.warmupMin + c.rounds * c.workMin + (c.rounds - 1) * c.recoveryMin + c.cooldownMin;

function useTicker(running: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [running]);
  return now;
}

function Vo2Timer({ onFinish, log, setLog }: { onRoundEnd: () => void; onFinish: (sec: number) => void; log: CardioLog; setLog: (l: CardioLog) => void }) {
  const profile = useApp((s) => s.profile)!;
  const z = zones(profile);
  const phases = useMemo(() => vo2Phases(profile.cardio.vo2_4x4, z), [profile.cardio.vo2_4x4, z.max]); // eslint-disable-line react-hooks/exhaustive-deps
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0); // segundos acumulados antes de la última reanudación
  const startedAt = useRef<number | null>(null);
  useTicker(running);
  const total = phases.reduce((a, p) => a + p.sec, 0);
  const t = elapsed + (running && startedAt.current ? Math.max(0, Date.now() - startedAt.current) / 1000 : 0);
  let acc = 0;
  let idx = phases.length - 1;
  for (let i = 0; i < phases.length; i++) { if (t < acc + phases[i].sec) { idx = i; break; } acc += phases[i].sec; }
  if (t >= total) acc = total - phases[phases.length - 1].sec;
  const ph = phases[idx];
  const left = Math.max(0, acc + ph.sec - t);
  const lastIdx = useRef(idx);
  useEffect(() => {
    if (idx !== lastIdx.current) {
      lastIdx.current = idx;
      beep(ph.kind === 'work' ? 1040 : 660, 260, 2);
      buzz([300, 120, 300]);
    }
  }, [idx, ph.kind]);
  useEffect(() => {
    if (t >= total && running) {
      setRunning(false);
      beep(520, 500, 3);
      onFinish(total);
    }
  }, [t, total, running, onFinish]);

  const toggle = () => {
    if (running) { setElapsed(t); startedAt.current = null; setRunning(false); }
    else { startedAt.current = Date.now(); setRunning(true); }
  };
  const skip = () => {
    const end = acc + ph.sec;
    setElapsed(end);
    if (running) startedAt.current = Date.now();
  };
  const currentRound = ph.kind === 'recovery' || ph.kind === 'cooldown' ? ph.round ?? (ph.kind === 'cooldown' ? phases.filter((p) => p.kind === 'work').length : undefined) : undefined;

  return (
    <div className="card">
      <div className={`hr-target phase-${ph.kind}`}><b>{ph.name}</b></div>
      <div className={`timer phase-${ph.kind}`}>{mmss(left)}</div>
      <div className="hr-target">FC objetivo <b>{ph.hr[0]}–{ph.hr[1]}</b> lpm</div>
      <div className="tiny muted" style={{ textAlign: 'center' }}>Total {mmss(t)} / {mmss(total)}</div>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="primary grow" onClick={toggle}>{running ? 'Pausa' : t > 0 ? 'Reanudar' : 'Empezar'}</button>
        <button onClick={skip}>Saltar fase</button>
        <button onClick={() => onFinish(Math.round(t))}>Terminar</button>
      </div>
      {currentRound && log.rounds && (
        <div className="info" style={{ marginTop: 8 }}>
          <b>Ronda {currentRound} terminada:</b> FC media y potencia media (opcional)
          <div className="grid2" style={{ marginTop: 6 }}>
            <NumInput value={log.rounds[currentRound - 1]?.avgHr || undefined} ariaLabel="FC media de la ronda" placeholder="FC media"
              onChange={(v) => setLog({ ...log, rounds: log.rounds!.map((r, i) => (i === currentRound - 1 ? { ...r, avgHr: v ?? 0 } : r)) })} />
            <NumInput value={log.rounds[currentRound - 1]?.avgPowerW} ariaLabel="Potencia media de la ronda" placeholder="Potencia W"
              onChange={(v) => setLog({ ...log, rounds: log.rounds!.map((r, i) => (i === currentRound - 1 ? { ...r, avgPowerW: v } : r)) })} />
          </div>
        </div>
      )}
    </div>
  );
}

function Z2Timer({ target, hr, onFinish }: { target: number; hr: [number, number]; onFinish: (sec: number) => void }) {
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef<number | null>(null);
  useTicker(running);
  const t = elapsed + (running && startedAt.current ? Math.max(0, Date.now() - startedAt.current) / 1000 : 0);
  const warned = useRef(false);
  useEffect(() => {
    if (!warned.current && t >= target * 60) { warned.current = true; beep(880, 300, 3); buzz([300, 100, 300]); }
  }, [t, target]);
  const toggle = () => {
    if (running) { setElapsed(t); startedAt.current = null; setRunning(false); }
    else { startedAt.current = Date.now(); setRunning(true); }
  };
  return (
    <div className="card">
      <div className="timer phase-recovery">{mmss(t)}</div>
      <div className="hr-target">FC objetivo <b>{hr[0]}–{hr[1]}</b> lpm · objetivo {target} min</div>
      {t >= (target * 60) / 2 && t < (target * 60) / 2 + 60 && <div className="info">Mitad de la sesión: anota tu FC media de la primera mitad.</div>}
      <div className="row" style={{ marginTop: 8 }}>
        <button className="primary grow" onClick={toggle}>{running ? 'Pausa' : t > 0 ? 'Reanudar' : 'Empezar'}</button>
        <button onClick={() => { setRunning(false); onFinish(Math.round(t)); }}>Terminar</button>
      </div>
    </div>
  );
}

function CardioForm({ log, setLog }: { log: CardioLog; setLog: (l: CardioLog) => void }) {
  const up = (p: Partial<CardioLog>) => setLog({ ...log, ...p });
  return (
    <div className="stack" style={{ marginTop: 10 }}>
      <div className="grid2">
        <Field label="Fecha"><input type="date" value={log.date} onChange={(e) => up({ date: e.target.value })} /></Field>
        <Field label="Tipo">
          <select value={log.kind} onChange={(e) => up({ kind: e.target.value as CardioLog['kind'] })}>
            <option value="vo2_4x4">4×4</option><option value="zone2">Zona 2</option><option value="other">Otro</option>
          </select>
        </Field>
        <Field label="Duración (min)"><NumInput value={log.durationMin} onChange={(v) => up({ durationMin: v })} /></Field>
        <Field label="FC media"><NumInput value={log.avgHr} onChange={(v) => up({ avgHr: v })} /></Field>
        <Field label="FC pico"><NumInput value={log.peakHr} onChange={(v) => up({ peakHr: v })} /></Field>
        <Field label="Potencia media (W)"><NumInput value={log.avgPowerW} onChange={(v) => up({ avgPowerW: v })} /></Field>
        <Field label="RPE (1-10)"><NumInput value={log.rpe} onChange={(v) => up({ rpe: v })} /></Field>
      </div>
      {log.kind === 'zone2' && (
        <div className="grid2">
          <Field label="FC 1.ª mitad (opcional)"><NumInput value={log.firstHalfHr} onChange={(v) => up({ firstHalfHr: v })} /></Field>
          <Field label="FC 2.ª mitad (opcional)"><NumInput value={log.secondHalfHr} onChange={(v) => up({ secondHalfHr: v })} /></Field>
        </div>
      )}
      {log.kind === 'vo2_4x4' && (
        <div>
          <div className="row spread"><h3>Rondas</h3>
            <button className="sm" onClick={() => up({ rounds: [...(log.rounds ?? []), { avgHr: 0 }] })}>+ Ronda</button>
          </div>
          {(log.rounds ?? []).map((r, i) => (
            <div key={i} className="grid2" style={{ marginBottom: 6 }}>
              <Field label={`R${i + 1} FC media`}>
                <NumInput value={r.avgHr || undefined} onChange={(v) => up({ rounds: log.rounds!.map((x, j) => (j === i ? { ...x, avgHr: v ?? 0 } : x)) })} />
              </Field>
              <Field label={`R${i + 1} potencia (W)`}>
                <NumInput value={r.avgPowerW} onChange={(v) => up({ rounds: log.rounds!.map((x, j) => (j === i ? { ...x, avgPowerW: v } : x)) })} />
              </Field>
            </div>
          ))}
        </div>
      )}
      <Field label="Nota"><textarea value={log.note ?? ''} onChange={(e) => up({ note: e.target.value || undefined })} /></Field>
    </div>
  );
}
