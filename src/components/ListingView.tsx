import { useEffect, useRef, useState } from 'react';
import type { Details, Listing } from '../../supabase/functions/generate/listing.ts';
import { VINTED_CONDITIONS } from '../../supabase/functions/generate/listing.ts';
import { deleteListing, photoUrls, reviseListing, updateListing, type ListingPatch } from '../lib/api.ts';
import { askingPrice, detailRows, errText, KIND_LABEL, priceText, setDetail, STATUS_LABEL, type ListingRow, type Status } from '../lib/format.ts';
import type { Photo } from '../lib/images.ts';
import { copyText, toast, useEstimatedProgress } from '../lib/ui.ts';
import ProgressBar from './ProgressBar.tsx';

const TWEAKS = ['Shorter', 'More detail', 'More casual', 'More dressy', 'Fewer emojis', 'Different title'];

interface Props {
  row: ListingRow;
  photos: Photo[];          // full photos still in memory (only right after creating); [] when opened from history
  closing: string;
  onChange: (row: ListingRow) => void;
  onDeleted: (id: string) => void;
  onBack: () => void;
}

function CopyBtn({ text, label }: { text: string; label: string }) {
  return <button className="copy" disabled={!text} onClick={() => void copyText(text, `${label} copied`)}>Copy</button>;
}

export default function ListingView({ row, photos, closing, onChange, onDeleted, onBack }: Props) {
  const [draft, setDraft] = useState(row);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [saveErr, setSaveErr] = useState('');
  const [tweak, setTweak] = useState('');
  const [revising, setRevising] = useState(false);
  const [err, setErr] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const pending = useRef<ListingPatch>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progress = useEstimatedProgress(revising, 14);

  useEffect(() => { setDraft(row); }, [row.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (photos.length || !row.photo_paths.length) return;
    photoUrls(row.photo_paths).then(setUrls).catch((e) => toast(errText(e), 'err'));
  }, [row.id, row.photo_paths.join('|'), photos.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const flush = async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const patch = pending.current;
    if (!Object.keys(patch).length) return;
    pending.current = {};
    setSaveState('saving');
    try {
      const saved = await updateListing(row.id, patch);
      setSaveState('saved'); setSaveErr('');
      onChange(saved);
    } catch (e) {
      pending.current = { ...patch, ...pending.current };
      setSaveState('error'); setSaveErr(errText(e));
    }
  };
  useEffect(() => () => { void flush(); }, []); // save anything left when leaving this screen

  const change = (patch: ListingPatch, now = false) => {
    setDraft((d) => ({ ...d, ...patch }));
    pending.current = { ...pending.current, ...patch };
    setSaveState('saving');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), now ? 0 : 800);
  };
  const changeDetail = (key: keyof Details, value: string) => change({ details: setDetail(draft.details, key, value) });

  const revise = async (instruction: string) => {
    const ins = instruction.trim();
    if (!ins) return;
    setRevising(true); setErr('');
    try {
      await flush();
      const current: Listing = {
        kind: draft.kind, title: draft.title, description: draft.description, details: draft.details,
        price_low: draft.price_low, price_high: draft.price_high, price_note: draft.price_note, checks: draft.checks,
      };
      const next = await reviseListing(current, ins, photos, { notes: draft.notes, closing });
      change({ ...next }, true);
      setTweak('');
      toast('Updated ✓');
    } catch (e) {
      setErr(errText(e));
    } finally {
      setRevising(false);
    }
  };

  const doDelete = async () => {
    try { await deleteListing(row); onDeleted(row.id); toast('Deleted'); }
    catch (e) { setErr(errText(e)); setConfirmDelete(false); }
  };

  const rows = detailRows(draft.kind, draft.details);
  const asking = askingPrice(draft.price_low, draft.price_high);
  const shown = photos.length ? photos.map((p) => p.preview) : row.photo_paths.map((p) => urls[p]).filter(Boolean);

  return (
    <div className="screen listing">
      <div className="topbar">
        <button className="ghost back" onClick={() => { void flush(); onBack(); }}>‹ Back</button>
        <span className={`save-state ${saveState}`}>{saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Not saved' : 'Saved'}</span>
      </div>
      {saveState === 'error' && <div className="error">{saveErr} <button className="link" onClick={() => void flush()}>Try again</button></div>}

      {shown.length > 0 && <div className="photo-strip">{shown.map((u, i) => <img key={i} src={u} alt="" />)}</div>}

      <div className="chips status">
        {(['draft', 'listed', 'sold'] as Status[]).map((s) => (
          <button key={s} className={`chip ${draft.status === s ? 'on' : ''}`} onClick={() => change({ status: s }, true)}>{STATUS_LABEL[s]}</button>
        ))}
        <span className="muted small kind-tag">{KIND_LABEL[draft.kind]}</span>
      </div>

      {draft.checks.length > 0 && (
        <section className="card checks">
          <div className="section-head"><span>⚠️ Double-check before posting</span></div>
          <ul>{draft.checks.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </section>
      )}

      <section className="card">
        <div className="section-head"><span>Title</span><span className="muted small">{draft.title.length} chars</span><CopyBtn text={draft.title} label="Title" /></div>
        <textarea className="title-box" rows={2} value={draft.title} onChange={(e) => change({ title: e.target.value.replace(/\n/g, ' ') })} />
      </section>

      <section className="card">
        <div className="section-head"><span>Description</span><CopyBtn text={draft.description} label="Description" /></div>
        <textarea className="desc-box" rows={12} value={draft.description} onChange={(e) => change({ description: e.target.value })} />
      </section>

      <section className="card">
        <div className="section-head"><span>Item details</span><span className="muted small">for the Vinted form</span></div>
        <div className="details">
          {rows.map((r) => (
            <div className="detail" key={r.key}>
              <span className="detail-label">{r.label}</span>
              {r.key === 'condition' ? (
                <select value={r.value} onChange={(e) => changeDetail('condition', e.target.value)}>
                  <option value="">—</option>
                  {VINTED_CONDITIONS.map((c) => <option key={c}>{c}</option>)}
                </select>
              ) : (
                <input value={r.value} placeholder="—" onChange={(e) => changeDetail(r.key, e.target.value)} />
              )}
              <CopyBtn text={r.value} label={r.label} />
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="section-head"><span>Price</span><span className="price-big">{priceText(draft.price_low, draft.price_high) || '—'}</span></div>
        <div className="price-row">
          <label>Low $<input inputMode="numeric" value={draft.price_low ?? ''} onChange={(e) => change({ price_low: e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value) || 0)) })} /></label>
          <label>High $<input inputMode="numeric" value={draft.price_high ?? ''} onChange={(e) => change({ price_high: e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value) || 0)) })} /></label>
          {asking !== null && <button className="copy" onClick={() => void copyText(String(asking), `$${asking} copied`)}>Copy ${asking}</button>}
        </div>
        {draft.price_note && <p className="muted small">{draft.price_note}</p>}
      </section>

      <section className="card">
        <div className="section-head"><span>Change something</span></div>
        <div className="chips small-chips">
          {TWEAKS.map((t) => <button key={t} className="chip" disabled={revising} onClick={() => void revise(t === 'Different title' ? 'Write a different title' : `Make the description ${t.toLowerCase()}`)}>{t}</button>)}
        </div>
        <form className="tweak" onSubmit={(e) => { e.preventDefault(); void revise(tweak); }}>
          <input value={tweak} disabled={revising} placeholder='e.g. "it’s size M"' onChange={(e) => setTweak(e.target.value)} />
          <button className="primary" type="submit" disabled={revising || !tweak.trim()}>Update</button>
        </form>
        {revising && <ProgressBar value={progress} label="Updating your listing…" />}
        {!photos.length && <p className="muted small">Changes are made from the text (the full-size photos are only kept while you're making a new listing).</p>}
      </section>

      {draft.notes && <p className="muted small notes-line">Your notes: {draft.notes}</p>}
      {err && <div className="error">{err}</div>}

      <div className="danger-zone">
        {confirmDelete ? (
          <>
            <span>Delete this listing for good?</span>
            <button className="danger" onClick={() => void doDelete()}>Delete</button>
            <button className="ghost" onClick={() => setConfirmDelete(false)}>Keep</button>
          </>
        ) : (
          <button className="ghost danger-text" onClick={() => setConfirmDelete(true)}>Delete listing</button>
        )}
      </div>
    </div>
  );
}
