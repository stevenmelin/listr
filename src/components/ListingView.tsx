import { useEffect, useRef, useState } from 'react';
import type { Details } from '../../supabase/functions/generate/listing.ts';
import { MAX_IMAGES, VINTED_CONDITIONS } from '../../supabase/functions/generate/listing.ts';
import { addPhotos, deleteListing, getListing, photoUrls, removePhoto, updateListing, type ListingPatch } from '../lib/api.ts';
import { askingPrice, detailRows, errText, KIND_LABEL, phaseOf, priceText, setDetail, STATUS_LABEL, type ListingRow, type Status } from '../lib/format.ts';
import { imageFiles, preparePhoto, type Photo } from '../lib/images.ts';
import { isUploadingHere, requestWriting } from '../lib/jobs.ts';
import { copyText, toast, useEstimatedProgress } from '../lib/ui.ts';
import ProgressBar from './ProgressBar.tsx';

const TWEAKS = ['Shorter', 'More detail', 'More casual', 'More dressy', 'Fewer emojis', 'Different title'];
const NEW_PHOTOS_INSTRUCTION =
  'New photos were added. Update the listing using everything you can see in all of the photos (brand, size, material, condition, details), and remove any "checks" the new photos answer.';

interface Props {
  row: ListingRow;
  photos: Photo[];          // photos still on this device (right after creating) — shown until the saved copies load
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
  const [err, setErr] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [photoWork, setPhotoWork] = useState<{ done: number; total: number; label: string } | null>(null);
  const [newPhotos, setNewPhotos] = useState(0); // added since the listing was last written
  const [, setTick] = useState(0);
  const pending = useRef<ListingPatch>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastState = useRef(row.gen_state);

  const phase = phaseOf(row, isUploadingHere(row.id));
  const busy = phase === 'busy';
  const fresh = !row.title && !row.description; // never written yet
  const progress = useEstimatedProgress(busy, row.gen_state === 'uploading' ? 6 : 20, row.gen_started_at && row.gen_state === 'working' ? Date.parse(row.gen_started_at) : undefined);

  useEffect(() => { setDraft(row); }, [row.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // When the server finishes, show what it wrote
  useEffect(() => {
    const was = lastState.current;
    lastState.current = row.gen_state;
    if (row.gen_state === 'done' && was !== 'done') {
      setDraft(row);
      setNewPhotos(0);
      setTweak('');
      if (was === 'working' || was === 'uploading') toast(!draft.title && !draft.description ? 'Listing ready ✓' : 'Updated ✓');
    }
  }, [row]); // eslint-disable-line react-hooks/exhaustive-deps

  // While it's being written, check on it every couple of seconds — and right away when coming back to the app
  useEffect(() => {
    if (!busy) return;
    let alive = true;
    const check = async () => {
      try { const r = await getListing(row.id); if (alive && r) onChange(r); }
      catch (e) { if (alive) setErr(errText(e)); }
      if (alive) setTick((t) => t + 1);
    };
    const id = setInterval(() => void check(), 2500);
    const onVis = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [busy, row.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const need = row.photo_paths.filter((p) => !urls[p]);
    if (!need.length) return;
    photoUrls(need).then((u) => setUrls((old) => ({ ...old, ...u }))).catch((e) => toast(errText(e), 'err'));
  }, [row.photo_paths.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (!ins || busy) return;
    setErr('');
    await flush();
    lastState.current = 'working';
    await requestWriting(row, { mode: 'revise', listing_id: row.id, instruction: ins, closing }, onChange);
  };

  const retry = async () => {
    setErr('');
    const req = row.gen_request ?? {};
    lastState.current = 'working';
    if (req.mode === 'revise' && req.instruction && !fresh) {
      await requestWriting(row, { mode: 'revise', listing_id: row.id, instruction: req.instruction, closing }, onChange);
    } else {
      await requestWriting(row, { mode: 'create', listing_id: row.id, kind: req.kind ?? 'auto', closing }, onChange);
    }
  };

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setErr('');
    const room = MAX_IMAGES - row.photo_paths.length;
    if (room <= 0) { setErr(`That's the limit of ${MAX_IMAGES} photos. Remove one to add another.`); return; }
    const take = files.slice(0, room);
    if (files.length > room) toast(`Only the first ${room} photo${room === 1 ? '' : 's'} added (limit ${MAX_IMAGES}).`, 'err');
    const ready: Photo[] = [];
    const problems: string[] = [];
    for (let i = 0; i < take.length; i++) {
      setPhotoWork({ done: i, total: take.length, label: 'Preparing photos' });
      try { ready.push(await preparePhoto(take[i])); } catch (e) { problems.push(errText(e)); }
    }
    if (problems.length) setErr(problems.join('\n'));
    if (!ready.length) { setPhotoWork(null); return; }
    setPhotoWork({ done: 0, total: ready.length, label: 'Saving photos' });
    try {
      const { row: saved } = await addPhotos(row, ready, (d) => setPhotoWork({ done: d, total: ready.length, label: 'Saving photos' }));
      onChange(saved);
      if (!fresh) setNewPhotos((n) => n + ready.length);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setPhotoWork(null);
    }
  };

  const dropPhoto = async (path: string) => {
    setPhotoWork({ done: 0, total: 1, label: 'Removing photo' });
    try { onChange(await removePhoto(row, path)); }
    catch (e) { setErr(errText(e)); }
    finally { setPhotoWork(null); }
  };

  const doDelete = async () => {
    try { await deleteListing(row); onDeleted(row.id); toast('Deleted'); }
    catch (e) { setErr(errText(e)); setConfirmDelete(false); }
  };

  const rows = detailRows(draft.kind, draft.details);
  const asking = askingPrice(draft.price_low, draft.price_high);
  const locked = busy || !!photoWork;
  const local = !row.photo_paths.length ? photos.map((p) => p.preview) : [];

  return (
    <div className="screen listing">
      <div className="topbar">
        <button className="ghost back" onClick={() => { void flush(); onBack(); }}>‹ Back</button>
        <span className={`save-state ${saveState}`}>{saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Not saved' : 'Saved'}</span>
      </div>
      {saveState === 'error' && <div className="error">{saveErr} <button className="link" onClick={() => void flush()}>Try again</button></div>}

      {busy && (
        <section className="card working">
          <ProgressBar value={progress} label={row.gen_state === 'uploading' ? 'Saving photos…' : fresh ? 'Writing your listing…' : 'Updating your listing…'} />
          <p className="muted small">You can switch to another app — Listr keeps going and this listing will be ready when you come back.</p>
        </section>
      )}
      {(phase === 'error' || phase === 'interrupted' || phase === 'stuck') && (
        <div className="error">
          {phase === 'interrupted'
            ? "The photos didn't finish saving (the app was closed while uploading). Add the photos again below if any are missing, then tap Try again."
            : phase === 'stuck'
              ? 'This is taking much longer than it should. Tap Try again.'
              : row.gen_error || 'Something went wrong writing this listing.'}
          <div><button className="primary retry" onClick={() => void retry()} disabled={!!photoWork}>Try again</button></div>
        </div>
      )}

      <section className="card">
        <div className="section-head"><span>Photos</span><span className="muted small">{row.photo_paths.length || local.length}/{MAX_IMAGES}</span></div>
        <div className="photo-grid">
          {local.map((u, i) => (
            <div className="photo" key={`local-${i}`}><img src={u} alt="" />{i === 0 && <span className="photo-main">Main</span>}</div>
          ))}
          {row.photo_paths.map((p, i) => (
            <div className="photo" key={p}>
              {urls[p] && <img src={urls[p]} alt="" />}
              <button className="photo-x" aria-label="Remove photo" disabled={locked} onClick={() => void dropPhoto(p)}>×</button>
              {i === 0 && <span className="photo-main">Main</span>}
            </div>
          ))}
          {!local.length && row.photo_paths.length < MAX_IMAGES && (
            <button className="photo add" onClick={() => fileRef.current?.click()} disabled={locked}>
              <span className="plus">+</span><span>Add photos</span>
            </button>
          )}
        </div>
        <input
          ref={fileRef} type="file" accept="image/*" multiple hidden
          onChange={(e) => { const fs = imageFiles(e.target.files); e.target.value = ''; void addFiles(fs); }}
        />
        {photoWork && <ProgressBar value={photoWork.total ? photoWork.done / photoWork.total : 0} label={`${photoWork.label}…`} />}
        {newPhotos > 0 && !locked && (
          <button className="primary big" onClick={() => void revise(NEW_PHOTOS_INSTRUCTION)}>
            ✨ Update listing with the {newPhotos === 1 ? 'new photo' : `${newPhotos} new photos`}
          </button>
        )}
      </section>

      {!fresh && (
        <fieldset className="plain" disabled={busy}>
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
              {TWEAKS.map((t) => <button key={t} className="chip" disabled={locked} onClick={() => void revise(t === 'Different title' ? 'Write a different title' : `Make the description ${t.toLowerCase()}`)}>{t}</button>)}
            </div>
            <form className="tweak" onSubmit={(e) => { e.preventDefault(); void revise(tweak); }}>
              <input value={tweak} disabled={locked} placeholder='e.g. "it’s size M"' onChange={(e) => setTweak(e.target.value)} />
              <button className="primary" type="submit" disabled={locked || !tweak.trim()}>Update</button>
            </form>
          </section>
        </fieldset>
      )}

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
          <button className="ghost danger-text" onClick={() => setConfirmDelete(true)} disabled={busy}>Delete listing</button>
        )}
      </div>
    </div>
  );
}
