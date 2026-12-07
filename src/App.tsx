import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { closingLine, isAllowed, loadListings, sb } from './lib/api.ts';
import { errText, type ListingRow } from './lib/format.ts';
import type { Photo } from './lib/images.ts';
import { setToastHandler } from './lib/ui.ts';
import SignIn from './components/SignIn.tsx';
import NewListing from './components/NewListing.tsx';
import ListingView from './components/ListingView.tsx';
import History from './components/History.tsx';
import Settings from './components/Settings.tsx';

type Tab = 'new' | 'history' | 'settings';
const OPEN_KEY = 'listr.openListing'; // reopen the same listing if iPhone reloads the app while you were away
const savedOpen = () => { try { return localStorage.getItem(OPEN_KEY) || ''; } catch { return ''; } };

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [allowErr, setAllowErr] = useState('');
  const [tab, setTab] = useState<Tab>('new');
  const [listings, setListings] = useState<ListingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [open, setOpen] = useState<{ id: string; photos: Photo[] } | null>(() => (savedOpen() ? { id: savedOpen(), photos: [] } : null));
  useEffect(() => {
    try { if (open) localStorage.setItem(OPEN_KEY, open.id); else localStorage.removeItem(OPEN_KEY); }
    catch (e) { console.error('Could not remember the open listing:', e); }
  }, [open?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [toasts, setToasts] = useState<Array<{ id: number; msg: string; kind: 'ok' | 'err' }>>([]);
  const toastId = useRef(0);

  useEffect(() => {
    setToastHandler((msg, kind = 'ok') => {
      const id = ++toastId.current;
      setToasts((t) => [...t, { id, msg, kind }]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 7000 : 1800);
    });
  }, []);

  useEffect(() => {
    sb.auth.getSession().then(({ data, error }) => {
      if (error) setLoadErr(`Could not read your sign-in: ${error.message}`);
      setSession(data.session);
    });
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const uid = session?.user.id;
  const reload = useCallback(async () => {
    setLoading(true); setLoadErr('');
    try { setListings(await loadListings()); setLoadedOnce(true); } catch (e) { setLoadErr(errText(e)); } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (!uid) { setListings([]); setAllowed(null); return; }
    void reload();
    isAllowed().then(setAllowed).catch((e) => setAllowErr(errText(e)));
  }, [uid, reload]);

  // Coming back to the app (e.g. after posting on Vinted on another device) refreshes the list
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible' && uid) void reload(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [uid, reload]);

  // A remembered listing that no longer exists (deleted on another device) shouldn't stay open
  useEffect(() => {
    if (open && loadedOnce && !listings.some((l) => l.id === open.id)) setOpen(null);
  }, [loadedOnce, listings]); // eslint-disable-line react-hooks/exhaustive-deps

  if (session === undefined) return <div className="boot">Loading…</div>;
  if (!session) return <><SignIn />{loadErr && <div className="error">{loadErr}</div>}</>;

  const upsert = (row: ListingRow) => setListings((ls) => (ls.some((l) => l.id === row.id) ? ls.map((l) => (l.id === row.id ? row : l)) : [row, ...ls]));
  const openRow = listings.find((l) => l.id === open?.id);

  return (
    <div className="app">
      <main>
        {allowed === false && (
          <div className="error banner">This account ({session.user.email}) isn't approved to write listings yet. Ask Steven to add it in Supabase › Table Editor › allowed_emails.</div>
        )}
        {allowErr && <div className="error banner">{allowErr}</div>}
        <div hidden={!!openRow || tab !== 'new'}>
          <NewListing closing={closingLine(session)} onCreated={(row, photos) => { upsert(row); setOpen({ id: row.id, photos }); }} onRow={upsert} />
        </div>
        {openRow ? (
          <ListingView
            key={openRow.id}
            row={openRow}
            photos={open?.photos ?? []}
            closing={closingLine(session)}
            onChange={upsert}
            onDeleted={(id) => { setListings((ls) => ls.filter((l) => l.id !== id)); setOpen(null); }}
            onBack={() => setOpen(null)}
          />
        ) : (
          <>
            {tab === 'history' && <History listings={listings} loading={loading} loadErr={loadErr} onOpen={(r) => setOpen({ id: r.id, photos: [] })} onReload={() => void reload()} />}
            {tab === 'settings' && <Settings session={session} allowed={allowed} />}
          </>
        )}
      </main>
      <nav className="tabs">
        {([['new', '＋', 'New'], ['history', '☰', 'My listings'], ['settings', '⚙︎', 'Settings']] as const).map(([t, icon, label]) => (
          <button key={t} className={!openRow && tab === t ? 'on' : ''} onClick={() => { setOpen(null); setTab(t); }}>
            <span className="tab-icon">{icon}</span><span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}</div>
    </div>
  );
}
