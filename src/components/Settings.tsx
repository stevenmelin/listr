import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { APP_VERSION, WEB_APP_URL } from '../config.ts';
import { adminSetPassword, closingLine, isAdmin, saveClosingLine, signOut, usageLast30Days } from '../lib/api.ts';
import { errText } from '../lib/format.ts';
import { isDesktopApp, toast } from '../lib/ui.ts';

export default function Settings({ session, allowed }: { session: Session; allowed: boolean | null }) {
  const [closing, setClosing] = useState(closingLine(session));
  const [saving, setSaving] = useState(false);
  const [usage, setUsage] = useState<number | null>(null);
  const [err, setErr] = useState('');

  const [admin, setAdmin] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetPw, setResetPw] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetMsg, setResetMsg] = useState('');

  useEffect(() => {
    usageLast30Days().then(setUsage).catch((e) => setErr(errText(e)));
    isAdmin().then(setAdmin).catch((e) => setErr(errText(e)));
  }, []);

  const reset = async () => {
    setResetting(true); setResetMsg(''); setErr('');
    try {
      await adminSetPassword(resetEmail, resetPw);
      setResetMsg(`New password set for ${resetEmail.trim().toLowerCase()}. They can sign in with it now.`);
      setResetPw('');
    } catch (e) { setErr(errText(e)); } finally { setResetting(false); }
  };

  const save = async () => {
    setSaving(true); setErr('');
    try { await saveClosingLine(closing); toast('Saved ✓'); } catch (e) { setErr(errText(e)); } finally { setSaving(false); }
  };

  return (
    <div className="screen settings">
      <h2>Settings</h2>
      <section className="card">
        <div className="section-head"><span>Closing line</span><span className="muted small">added to every description</span></div>
        <textarea rows={2} value={closing} placeholder="e.g. Smoke-free, pet-free home 🏡 Bundle to save!" onChange={(e) => setClosing(e.target.value)} />
        <button className="primary" disabled={saving || closing.trim() === closingLine(session).trim()} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
      </section>

      <section className="card">
        <div className="section-head"><span>Account</span></div>
        <p>{session.user.email}</p>
        {allowed === false && <div className="error">This account isn't approved to write listings yet. Ask Steven to add {session.user.email} in Supabase (table allowed_emails).</div>}
        {usage !== null && <p className="muted small">Listings written or updated in the last 30 days: {usage}</p>}
        <button className="ghost" onClick={() => signOut().catch((e) => setErr(errText(e)))}>Sign out</button>
      </section>

      {admin && (
        <section className="card">
          <div className="section-head"><span>Reset a password</span><span className="muted small">admin</span></div>
          <p className="muted small">For an approved account that forgot its password.</p>
          <input type="email" autoCapitalize="none" autoComplete="off" placeholder="Their email" value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} />
          <input type="text" autoCapitalize="none" autoComplete="off" placeholder="New password (8+ characters)" value={resetPw} onChange={(e) => setResetPw(e.target.value)} style={{ marginTop: 8 }} />
          <button className="primary" disabled={resetting || !resetEmail.trim() || resetPw.length < 8} onClick={() => void reset()}>{resetting ? 'Setting…' : 'Set new password'}</button>
          {resetMsg && <p className="muted small">{resetMsg}</p>}
        </section>
      )}

      <section className="card">
        <div className="section-head"><span>About</span></div>
        <p className="muted small">Listr {APP_VERSION}{isDesktopApp() ? ' (desktop app)' : ''}</p>
        {!isDesktopApp() && <button className="ghost" onClick={() => location.reload()}>Check for update</button>}
        {isDesktopApp() && <p className="muted small">iPhone version: open {WEB_APP_URL} in Safari, then Share › Add to Home Screen.</p>}
      </section>
      {err && <div className="error">{err}</div>}
    </div>
  );
}
