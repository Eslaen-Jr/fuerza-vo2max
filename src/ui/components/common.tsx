import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', k);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="ghost" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Campo numérico que acepta coma decimal y vacío. */
export function NumInput({
  value, onChange, step = 'any', placeholder, ariaLabel, min, max,
}: {
  value: number | undefined | null;
  onChange: (v: number | undefined) => void;
  step?: number | 'any';
  placeholder?: string;
  ariaLabel?: string;
  min?: number;
  max?: number;
}) {
  const [txt, setTxt] = useState(value == null ? '' : String(value));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      setTxt(value == null ? '' : String(value));
      last.current = value;
    }
  }, [value]);
  return (
    <input
      inputMode="decimal"
      type="text"
      value={txt}
      placeholder={placeholder}
      aria-label={ariaLabel}
      data-step={step}
      onChange={(e) => {
        const t = e.target.value.replace(',', '.');
        setTxt(e.target.value);
        if (t.trim() === '') { last.current = undefined; onChange(undefined); return; }
        const n = Number(t);
        if (Number.isFinite(n)) {
          const clamped = min != null && n < min ? min : max != null && n > max ? max : n;
          last.current = clamped;
          onChange(clamped);
        }
      }}
    />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field">{label}{children}</label>;
}

/** Mantener pulsado (500 ms) o clic derecho. */
export function useLongPress(cb: () => void, ms = 500) {
  const t = useRef<number | null>(null);
  const clear = () => { if (t.current) { window.clearTimeout(t.current); t.current = null; } };
  return {
    onPointerDown: () => { clear(); t.current = window.setTimeout(cb, ms); },
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); cb(); },
  };
}

let audioCtx: AudioContext | null = null;
export function beep(freq = 880, ms = 220, times = 1) {
  try {
    audioCtx = audioCtx ?? new (window.AudioContext || (window as any).webkitAudioContext)();
    for (let i = 0; i < times; i++) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = freq;
      o.connect(g);
      g.connect(audioCtx.destination);
      const t0 = audioCtx.currentTime + i * (ms / 1000 + 0.12);
      g.gain.setValueAtTime(0.2, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + ms / 1000);
      o.start(t0);
      o.stop(t0 + ms / 1000);
    }
  } catch { /* sin audio */ }
}

export function buzz(pattern: number | number[] = [200, 100, 200]) {
  try { navigator.vibrate?.(pattern); } catch { /* sin vibración */ }
}

export const mmss = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export function download(filename: string, text: string, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

export function readFile(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsText(file);
  });
}

/** Temporizador de descanso corto. */
export function RestTimer({ seconds, onDone, label }: { seconds: number; onDone: () => void; label?: string }) {
  const [left, setLeft] = useState(seconds);
  const sound = useRef(true);
  useEffect(() => {
    const end = Date.now() + seconds * 1000;
    const id = window.setInterval(() => {
      const l = (end - Date.now()) / 1000;
      setLeft(l);
      if (l <= 0) {
        window.clearInterval(id);
        if (sound.current) beep(990, 180, 2);
        buzz(200);
        onDone();
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [seconds, onDone]);
  return (
    <div className="info row spread">
      <span>{label ?? 'Descanso'}: <b className="mono">{mmss(left)}</b></span>
      <button className="sm ghost" onClick={onDone}>Saltar</button>
    </div>
  );
}
