import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './styles.css';
import { errText } from './lib/format.ts';
import { isDesktopApp } from './lib/ui.ts';

const root = document.getElementById('root')!;
if (isDesktopApp()) document.documentElement.classList.add('desktop');

try {
  createRoot(root).render(<StrictMode><App /></StrictMode>);
} catch (e) {
  root.textContent = `Listr could not start:\n\n${errText(e)}`;
  root.className = 'fatal';
}
window.addEventListener('unhandledrejection', (ev) => console.error('Unhandled:', ev.reason));

if ('serviceWorker' in navigator && !isDesktopApp() && location.protocol === 'https:') {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((e) => console.error('Offline support failed to install:', e));
}
