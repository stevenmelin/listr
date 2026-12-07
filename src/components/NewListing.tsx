import { useEffect, useRef, useState } from 'react';
import type { Kind } from '../../supabase/functions/generate/listing.ts';
import { MAX_IMAGES } from '../../supabase/functions/generate/listing.ts';
import { createDraft } from '../lib/api.ts';
import { runCreate } from '../lib/jobs.ts';
import { errText, type ListingRow } from '../lib/format.ts';
import { imageFiles, preparePhoto, type Photo } from '../lib/images.ts';
import { toast } from '../lib/ui.ts';
import ProgressBar from './ProgressBar.tsx';

const KIND_CHOICES: Array<[Kind | 'auto', string]> = [['auto', 'Auto'], ['clothing', 'Clothing'], ['book', 'Book'], ['other', 'Other']];
const NOTE_CHIPS = ['New with tags', 'New without tags', 'Worn once', 'Excellent condition', 'Size ', 'Small flaw: '];

interface Props { closing: string; onCreated: (row: ListingRow, photos: Photo[]) => void; onRow: (row: ListingRow) => void }

export default function NewListing({ closing, onCreated, onRow }: Props) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [kind, setKind] = useState<Kind | 'auto'>('auto');
  const [notes, setNotes] = useState('');
  const [preparing, setPreparing] = useState<{ done: number; total: number } | null>(null);
  const [working, setWorking] = useState(false);
  const [err, setErr] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setErr('');
    const room = MAX_IMAGES - photos.length;
    if (room <= 0) { setErr(`That's the limit of ${MAX_IMAGES} photos. Remove one to add another.`); return; }
    const take = files.slice(0, room);
    if (files.length > room) toast(`Only the first ${room} photo${room === 1 ? '' : 's'} added (limit ${MAX_IMAGES}).`, 'err');
    setPreparing({ done: 0, total: take.length });
    const added: Photo[] = [];
    const problems: string[] = [];
    for (const f of take) {
      try { added.push(await preparePhoto(f)); } catch (e) { problems.push(errText(e)); }
      setPreparing({ done: added.length + problems.length, total: take.length });
    }
    setPreparing(null);
    setPhotos((p) => [...p, ...added]);
    if (problems.length) setErr(problems.join('\n'));
  };

  // Desktop: paste photos with Ctrl/Cmd+V anywhere on this screen
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = imageFiles(e.clipboardData?.items);
      if (files.length) { e.preventDefault(); void addFiles(files); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const remove = (id: string) => setPhotos((p) => p.filter((x) => { if (x.id === id) URL.revokeObjectURL(x.preview); return x.id !== id; }));
  const move = (i: number) => setPhotos((p) => { if (i <= 0) return p; const n = [...p]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; });

  const addChip = (c: string) => {
    const t = notes.trim();
    const next = t ? `${t}${/[.,;]$/.test(t) ? '' : ','} ${c}` : c;
    setNotes(next);
    requestAnimationFrame(() => { const el = notesRef.current; if (el) { el.focus(); el.setSelectionRange(next.length, next.length); } });
  };

  const generate = async () => {
    if (!photos.length) { setErr('Add at least one photo first.'); return; }
    setWorking(true); setErr('');
    try {
      // Save an empty listing first and open it; the photos upload and the server writes it from there,
      // so switching apps or leaving this screen doesn't lose anything.
      const row = await createDraft(kind, notes);
      const ps = photos, k = kind;
      onCreated(row, ps);
      setPhotos([]); setNotes(''); setKind('auto');
      void runCreate(row, ps, k, closing, onRow);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setWorking(false);
    }
  };

  return (
    <div
      className={`screen new ${dragOver ? 'drag' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); void addFiles(imageFiles(e.dataTransfer.files)); }}
    >
      <h2>New listing</h2>

      <section className="card">
        <div className="section-head"><span>Photos</span><span className="muted small">{photos.length}/{MAX_IMAGES} · include the tags & labels</span></div>
        <div className="photo-grid">
          {photos.map((p, i) => (
            <div className="photo" key={p.id}>
              <img src={p.preview} alt={p.name} />
              <button className="photo-x" aria-label="Remove photo" onClick={() => remove(p.id)} disabled={working}>×</button>
              {i > 0 && <button className="photo-left" aria-label="Move earlier" onClick={() => move(i)} disabled={working}>‹</button>}
              {i === 0 && <span className="photo-main">Main</span>}
            </div>
          ))}
          {photos.length < MAX_IMAGES && (
            <button className="photo add" onClick={() => fileRef.current?.click()} disabled={working || !!preparing}>
              <span className="plus">+</span><span>Add photos</span>
            </button>
          )}
        </div>
        <input
          ref={fileRef} type="file" accept="image/*" multiple hidden
          onChange={(e) => { const fs = imageFiles(e.target.files); e.target.value = ''; void addFiles(fs); }}
        />
        {preparing && <ProgressBar value={preparing.done / preparing.total} label={`Preparing photos ${preparing.done}/${preparing.total}`} />}
        <p className="muted small">Tip: tap Add photos, choose <b>Photo Library</b>, and tap several photos to add them all at once. You can also add more any time later.</p>
        <p className="muted small desktop-only">On a computer: drag photos here, or paste with Ctrl/Cmd+V.</p>
      </section>

      <section className="card">
        <div className="section-head"><span>What is it?</span></div>
        <div className="chips">
          {KIND_CHOICES.map(([k, label]) => (
            <button key={k} className={`chip ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)} disabled={working}>{label}</button>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="section-head"><span>Anything to mention?</span><span className="muted small">optional</span></div>
        <textarea
          ref={notesRef} rows={3} value={notes} disabled={working}
          placeholder="e.g. New with tags, size M, tiny mark on the left sleeve"
          onChange={(e) => setNotes(e.target.value)}
        />
        <div className="chips small-chips">
          {NOTE_CHIPS.map((c) => <button key={c} className="chip" onClick={() => addChip(c)} disabled={working}>+ {c.trim().replace(/:$/, '')}</button>)}
        </div>
      </section>

      {err && <div className="error">{err}</div>}
      <button className="primary big sticky" onClick={() => void generate()} disabled={working || !!preparing || !photos.length}>
        {working ? 'Starting…' : '✨ Write my listing'}
      </button>
    </div>
  );
}
