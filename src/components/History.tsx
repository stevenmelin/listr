import { useEffect, useMemo, useState } from 'react';
import { photoUrls } from '../lib/api.ts';
import { errText, matchesSearch, priceText, shortDate, STATUS_LABEL, type ListingRow, type Status } from '../lib/format.ts';
import { toast } from '../lib/ui.ts';

interface Props { listings: ListingRow[]; loading: boolean; loadErr: string; onOpen: (row: ListingRow) => void; onReload: () => void }

export default function History({ listings, loading, loadErr, onOpen, onReload }: Props) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [urls, setUrls] = useState<Record<string, string>>({});

  const shown = useMemo(
    () => listings.filter((l) => (filter === 'all' || l.status === filter) && matchesSearch(l, q)),
    [listings, q, filter],
  );
  const firstPhotos = useMemo(() => shown.slice(0, 200).map((l) => l.photo_paths[0]).filter(Boolean), [shown]);
  useEffect(() => {
    if (!firstPhotos.length) return;
    photoUrls(firstPhotos).then((u) => setUrls((old) => ({ ...old, ...u }))).catch((e) => toast(errText(e), 'err'));
  }, [firstPhotos.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => {
    const c = { all: listings.length, draft: 0, listed: 0, sold: 0 };
    for (const l of listings) c[l.status]++;
    return c;
  }, [listings]);

  return (
    <div className="screen history">
      <div className="topbar"><h2>My listings</h2><button className="ghost" onClick={onReload} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button></div>
      <input className="search" type="search" placeholder="Search titles, brands, sizes…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="chips">
        {(['all', 'draft', 'listed', 'sold'] as const).map((s) => (
          <button key={s} className={`chip ${filter === s ? 'on' : ''}`} onClick={() => setFilter(s)}>
            {s === 'all' ? 'All' : STATUS_LABEL[s]} <span className="count">{counts[s]}</span>
          </button>
        ))}
      </div>
      {loadErr && <div className="error">{loadErr} <button className="link" onClick={onReload}>Try again</button></div>}
      {!loading && !loadErr && shown.length === 0 && (
        <p className="muted empty">{listings.length ? 'Nothing matches.' : 'No listings yet. Tap New to make your first one.'}</p>
      )}
      <ul className="list">
        {shown.map((l) => (
          <li key={l.id}>
            <button className="row" onClick={() => onOpen(l)}>
              {l.photo_paths[0] && urls[l.photo_paths[0]] ? <img src={urls[l.photo_paths[0]]} alt="" /> : <div className="thumb-blank">{l.kind === 'book' ? '📖' : '👚'}</div>}
              <div className="row-text">
                <div className="row-title">{l.title || (l.gen_state === 'error' ? '(not written — open to retry)' : '(writing…)')}</div>
                <div className="muted small">{[priceText(l.price_low, l.price_high), l.details.size, shortDate(l.created_at)].filter(Boolean).join(' · ')}</div>
              </div>
              {l.gen_state === 'working' || l.gen_state === 'uploading' ? <span className="badge">Writing…</span> : l.gen_state === 'error' ? <span className="badge err">Problem</span> : <span className={`badge ${l.status}`}>{STATUS_LABEL[l.status]}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
