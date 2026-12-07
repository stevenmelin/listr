// Small browser helpers shared by the screens.
import { useEffect, useState } from 'react';

type ToastFn = (msg: string, kind?: 'ok' | 'err') => void;
let toastFn: ToastFn = () => {};
export const setToastHandler = (f: ToastFn) => { toastFn = f; };
export const toast: ToastFn = (m, k) => toastFn(m, k);

/** Copies text; works in iPhone Safari, the home-screen app, and the desktop app. Throws the real reason on failure. */
export async function copyText(text: string, label = 'Copied'): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.remove();
      if (!ok) throw new Error('the browser refused to copy');
    }
    toast(`${label} ✓`);
  } catch (e) {
    toast(`Couldn't copy: ${e instanceof Error ? e.message : String(e)}`, 'err');
  }
}

/** Animated progress for work whose length we can only estimate (the AI call). */
export function useEstimatedProgress(running: boolean, seconds: number, startedAt?: number) {
  const [p, setP] = useState(0);
  useEffect(() => {
    if (!running) { setP(0); return; }
    const t0 = startedAt && startedAt <= Date.now() ? startedAt : Date.now();
    const id = setInterval(() => {
      const t = (Date.now() - t0) / 1000;
      setP(Math.min(0.97, 1 - Math.exp(-t / (seconds / 2.3)))); // ~90% at the estimate, then creeps
    }, 150);
    return () => clearInterval(id);
  }, [running, seconds, startedAt]);
  return p;
}

export const isDesktopApp = () => typeof window !== 'undefined' && 'listrDesktop' in window;
