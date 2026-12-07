import { useEffect, useState } from 'react';
import { useApp } from '../state/store';
import FirstRun from './screens/FirstRun';
import Today from './screens/Today';
import Cycle from './screens/Cycle';
import Progress from './screens/Progress';
import Review from './screens/Review';
import Settings from './screens/Settings';

export type Tab = 'today' | 'cycle' | 'progress' | 'review' | 'settings';

const TABS: { id: Tab; label: string; ico: string }[] = [
  { id: 'today', label: 'Hoy', ico: '🏋️' },
  { id: 'cycle', label: 'Ciclo', ico: '🗓️' },
  { id: 'progress', label: 'Progreso', ico: '📈' },
  { id: 'review', label: 'Revisión', ico: '✅' },
  { id: 'settings', label: 'Ajustes', ico: '⚙️' },
];

function useTheme() {
  const theme = useApp((s) => s.profile?.theme ?? 'auto');
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'auto' && mq.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b1120' : '#f5f7fb');
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}

function Toast() {
  const toast = useApp((s) => s.toast);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!toast) return;
    setShow(true);
    const t = window.setTimeout(() => setShow(false), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);
  if (!toast || !show) return null;
  return <div className="toast" role="status">{toast.text}</div>;
}

export default function App() {
  const { loaded, profile, init, error } = useApp();
  const pending = useApp((s) => s.recs.filter((r) => r.status === 'pending').length);
  const [tab, setTab] = useState<Tab>('today');
  useTheme();
  useEffect(() => { init(); }, [init]);
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);

  if (!loaded) return <div className="app muted">Cargando…</div>;
  if (error) return <div className="app"><div className="error">No se pudo abrir la base de datos: {error}</div></div>;
  if (!profile?.setupDone) return <FirstRun />;

  return (
    <>
      <main className="app">
        {tab === 'today' && <Today goTo={setTab} />}
        {tab === 'cycle' && <Cycle goTo={setTab} />}
        {tab === 'progress' && <Progress />}
        {tab === 'review' && <Review />}
        {tab === 'settings' && <Settings />}
      </main>
      <nav className="tabbar" aria-label="Secciones">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)} aria-current={tab === t.id}>
            <span className="ico" aria-hidden>{t.ico}</span>
            {t.label}
            {t.id === 'review' && pending > 0 && <span className="dot">{pending}</span>}
          </button>
        ))}
      </nav>
      <Toast />
    </>
  );
}
