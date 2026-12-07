import { useState } from 'react';
import { signIn } from '../lib/api.ts';
import { errText } from '../lib/format.ts';

export default function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [show, setShow] = useState(false);
  const go = async (create: boolean) => {
    setBusy(true); setErr('');
    try { await signIn(email, password, create); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="signin">
      <img src="./icon-192.png" alt="" className="signin-logo" />
      <h1>Listr</h1>
      <p className="muted">Snap your item. Get the title, description, details and price.</p>
      <form onSubmit={(e) => { e.preventDefault(); void go(false); }}>
        <label>Email<input type="email" name="username" autoComplete="username" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>Password<input type={show ? 'text' : 'password'} name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password</label>
        {err && <div className="error">{err}</div>}
        <button className="primary big" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <button className="ghost" type="button" disabled={busy} onClick={() => void go(true)}>First time? Create account</button>
      </form>
      <p className="muted small">Use the same email and password on your iPhone and computer, and your listings show up on both.</p>
      <p className="muted small">Forgot your password? On iPhone, check the Passwords app (search "stevenmelin"). Otherwise ask Steven to set a new one in his Listr › Settings.</p>
    </div>
  );
}
