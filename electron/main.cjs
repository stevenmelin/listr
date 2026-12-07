// Listr desktop shell (Windows + Mac). Serves the built web app from app://listr/
const { app, BrowserWindow, protocol, net, dialog, shell, Menu, screen, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const DIST = path.join(__dirname, '..', 'dist');
let win = null;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    protocol.handle('app', (req) => {
      const url = new URL(req.url);
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const file = path.normalize(path.join(DIST, rel));
      if (!file.startsWith(DIST)) return new Response('Forbidden', { status: 403 });
      if (!fs.existsSync(file)) return new Response(`Not found: ${rel}`, { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    if (!fs.existsSync(path.join(DIST, 'index.html'))) {
      dialog.showErrorBox('Listr', `The app files are missing (${path.join(DIST, 'index.html')}). The build is incomplete — run the build script again.`);
      app.quit();
      return;
    }
    buildMenu();
    createWindow();
  });
  // Closing the window quits Listr completely, on Windows and Mac.
  app.on('window-all-closed', () => app.quit());
  let quitting = false;
  app.on('before-quit', () => {
    if (quitting) return;
    quitting = true;
    setTimeout(() => app.exit(0), 4000).unref(); // safety net if anything keeps the app alive
  });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}

// ---------- remembered window size and position ----------
const prefsFile = () => path.join(app.getPath('userData'), 'window-prefs.json');
let prefs = { bounds: null, maximized: false, zoom: 1 };
function loadPrefs() {
  try { prefs = { ...prefs, ...JSON.parse(fs.readFileSync(prefsFile(), 'utf8')) }; }
  catch (e) { if (e.code !== 'ENOENT') console.error('Could not read window-prefs.json:', e); }
}
function savePrefs() {
  try { fs.writeFileSync(prefsFile(), JSON.stringify(prefs)); }
  catch (e) { dialog.showErrorBox('Listr', `Could not save window settings to ${prefsFile()}:\n\n${e.stack || e}`); }
}
function boundsVisible(b) {
  return b && screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x < a.x + a.width - 40 && b.x + b.width > a.x + 40 && b.y >= a.y - 10 && b.y < a.y + a.height - 40;
  });
}
function setZoom(z) {
  prefs.zoom = Math.round(Math.min(3, Math.max(0.5, z)) * 100) / 100;
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor(prefs.zoom);
  savePrefs();
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [mac ? { role: 'close' } : { role: 'quit', label: 'Exit' }] },
    { role: 'editMenu' }, // needed for Copy / Paste shortcuts on Mac
    {
      label: 'View',
      submenu: [
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => setZoom(1) },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => setZoom(prefs.zoom + 0.1) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => setZoom(prefs.zoom - 0.1) },
        { type: 'separator' },
        { role: 'reload' }, { role: 'toggleDevTools' }, { role: 'togglefullscreen' },
      ],
    },
    {
      role: 'help',
      submenu: [
        { label: 'Download Latest Version', click: () => shell.openExternal('https://github.com/stevenmelin/listr/releases/latest') },
        { label: `Version ${app.getVersion()}`, enabled: false },
      ],
    },
  ]));
}

function createWindow() {
  loadPrefs();
  const b = boundsVisible(prefs.bounds) ? prefs.bounds : { width: 960, height: 900 };
  win = new BrowserWindow({
    ...b, minWidth: 360, minHeight: 480,
    title: 'Listr',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, spellcheck: true },
  });
  if (prefs.maximized) win.maximize();
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) { e.preventDefault(); if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url); }
  });
  win.webContents.on('render-process-gone', (_e, d) => dialog.showErrorBox('Listr', `The window crashed (${d.reason}, exit code ${d.exitCode}). Restart Listr.`));
  win.webContents.on('did-fail-load', (_e, code, desc, url) => dialog.showErrorBox('Listr', `Failed to load ${url}: ${desc} (${code})`));
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(prefs.zoom));
  win.webContents.on('context-menu', (_e, params) => {
    const items = [];
    for (const s of params.dictionarySuggestions || []) items.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
    if (items.length) items.push({ type: 'separator' });
    items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    Menu.buildFromTemplate(items).popup();
  });
  const remember = () => {
    if (!win || win.isDestroyed()) return;
    prefs.maximized = win.isMaximized();
    if (!win.isMaximized() && !win.isMinimized() && !win.isFullScreen()) prefs.bounds = win.getBounds();
  };
  let t = null;
  const later = () => { clearTimeout(t); t = setTimeout(() => { remember(); savePrefs(); }, 500); };
  win.on('resize', later);
  win.on('move', later);
  win.on('close', () => { remember(); savePrefs(); });
  win.on('closed', () => { win = null; });
  win.loadURL('app://listr/index.html');
}

ipcMain.handle('listr:version', () => app.getVersion());
