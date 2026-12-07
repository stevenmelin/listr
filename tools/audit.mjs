#!/usr/bin/env node
// Static audit: needs only Node itself (no npm install). Checks that things are WIRED UP, not just that they compile.
// Run: node tools/audit.mjs
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const r = (p) => readFileSync(join(ROOT, p), 'utf8');
const rb = (p) => readFileSync(join(ROOT, p));
const problems = [];
let checks = 0;
const check = (ok, msg) => { checks++; if (!ok) problems.push(msg); };
const walk = (d, out = []) => {
  for (const f of readdirSync(join(ROOT, d))) {
    if (['node_modules', '.git', 'dist', 'release'].includes(f)) continue;
    const p = join(d, f);
    if (statSync(join(ROOT, p)).isDirectory()) walk(p, out); else out.push(p.replace(/\\/g, '/'));
  }
  return out;
};
const files = walk('.').map((f) => f.replace(/^\.\//, ''));
const pkg = JSON.parse(r('package.json'));
const src = files.filter((f) => f.startsWith('src/') && /\.(ts|tsx)$/.test(f));

// 1. Windows batch files must be CRLF (cmd.exe breaks on LF-only goto labels), and stay CRLF in git
for (const f of files.filter((f) => f.endsWith('.bat') || f.endsWith('.iss'))) {
  const b = rb(f).toString('latin1');
  check(!/[^\r]\n/.test(b) && b.includes('\r\n'), `${f}: must use CRLF line endings`);
}
check(/\*\.bat\s+text\s+eol=crlf/.test(r('.gitattributes')), '.gitattributes: *.bat must be eol=crlf');

// 2. .command scripts: executable in git, LF endings, bash shebang
for (const f of files.filter((f) => f.endsWith('.command'))) {
  const b = r(f);
  check(b.startsWith('#!/bin/bash'), `${f}: must start with #!/bin/bash`);
  check(!b.includes('\r'), `${f}: must use LF line endings`);
  let mode = '';
  try { mode = execSync(`git ls-files -s -- "${f}"`, { cwd: ROOT }).toString().slice(0, 6); } catch { /* not a git checkout */ }
  if (mode) check(mode === '100755', `${f}: not executable in git (run: git update-index --chmod=+x "${f}")`);
  else check((statSync(join(ROOT, f)).mode & 0o111) !== 0, `${f}: not executable`);
}

// 3. Required build scripts and plain-language docs exist
for (const f of ['mac/Build Mac App.command', 'mac/Build Mac DMG.command', 'windows/Build Windows App.bat', 'windows/Build Windows Installer.bat', 'installer/listr.iss',
  'START HERE - Windows.txt', 'START HERE - Mac.txt', 'START HERE - iPhone.txt', 'SETUP SERVER - Steven.txt', 'docs/README.txt'])
  check(existsSync(join(ROOT, f)), `missing ${f}`);

// 4. Package-only scripts must NOT rebuild the app
check(!/electron-builder|npm (ci|run build)/.test(r('mac/Build Mac DMG.command')), 'Build Mac DMG.command must not rebuild the app');
check(!/electron-builder|npm (ci|run build)/.test(r('windows/Build Windows Installer.bat')), 'Build Windows Installer.bat must not rebuild the app');

// 5. README ships INSIDE the DMG and the installer
const iss = r('installer/listr.iss');
check(/\[Files\][\s\S]*Source:\s*"\.\.\\docs\\README\.txt"/.test(iss), 'installer: README.txt missing from [Files]');
check(/\[Icons\][\s\S]*README[\s\S]*Filename:\s*"\{app\}\\README\.txt"/.test(iss), 'installer: README Start-menu shortcut missing');
check(/cp "docs\/README\.txt" "\$STAGE\//.test(r('mac/Build Mac DMG.command')), 'DMG: README.txt not staged next to the app');
check(/ln -s \/Applications/.test(r('mac/Build Mac DMG.command')), 'DMG: Applications shortcut missing');

// 6. Script paths line up with what electron-builder produces
check(iss.includes('release\\win-unpacked\\*') && r('windows/Build Windows Installer.bat').includes('release\\win-unpacked\\Listr.exe'), 'installer/bat paths do not match electron-builder win-unpacked output');
check(r('mac/Build Mac App.command').includes('release/mac-universal/Listr.app') && r('mac/Build Mac DMG.command').includes('release/mac-universal/Listr.app'), 'mac scripts disagree on the .app path');
check(pkg.build?.productName === 'Listr', 'package.json build.productName must be Listr (exe/app names depend on it)');
check(existsSync(join(ROOT, 'build/icon.png')) && existsSync(join(ROOT, 'build/icon.ico')), 'build/icon.png and build/icon.ico are required');
check(/Listr-\{#MyAppVersion\}-Windows-Setup/.test(iss) && /Listr-\$\{VERSION\}-Mac\.dmg/.test(r('mac/Build Mac DMG.command')), 'installer file names do not match what the workflow uploads');
for (const s of ['mac/Build Mac App.command', 'windows/Build Windows App.bat'])
  check(/npm run audit/.test(r(s)) && /npm test/.test(r(s)) && /npm run typecheck/.test(r(s)), `${s} must run audit, typecheck and tests before building`);

// 7. Desktop shell
const main = r('electron/main.cjs');
const pre = r('electron/preload.cjs');
const invoked = [...pre.matchAll(/invoke\('([^']+)'/g)].map((m) => m[1]);
const handled = new Set([...main.matchAll(/ipcMain\.handle\('([^']+)'/g)].map((m) => m[1]));
for (const c of invoked) check(handled.has(c), `IPC channel ${c} is invoked in preload but has no ipcMain.handle`);
check(pre.includes("exposeInMainWorld('listrDesktop'") && r('src/lib/ui.ts').includes("'listrDesktop' in window"), 'desktop bridge name differs between preload and app');
check(main.includes("loadURL('app://listr/index.html')"), 'electron must load app://listr/index.html (stable origin keeps the sign-in)');
check(/app\.on\('window-all-closed', \(\) => app\.quit\(\)\)/.test(main), 'closing the window must quit Listr on every platform');
check(/before-quit[\s\S]*app\.exit\(0\)/.test(main), 'missing forced-exit safety net on quit');
check(/role: 'editMenu'/.test(main), "Mac needs the Edit menu or Cmd+C / Cmd+V don't work");
check(/CloseApplications=no/.test(iss) && /function PrepareToInstall[\s\S]*CloseRunningListr/.test(iss) && /function InitializeUninstall[\s\S]*CloseRunningListr/.test(iss), 'installer/uninstaller must close a running Listr itself');
check(pkg.build?.files?.includes('dist/**') && pkg.build?.files?.includes('electron/**'), 'electron-builder must package dist/ and electron/');

// 8. The app never uses browser dialogs (they silently fail in the desktop app / home-screen app)
for (const f of src) check(!/(window\.)?\b(prompt|alert|confirm)\(/.test(r(f).replace(/\/\/.*$/gm, '')), `${f}: uses prompt/alert/confirm — use an in-app message instead`);

// 9. Every relative import resolves
for (const f of [...src, 'tests/listing.test.ts', 'tests/format.test.ts']) {
  for (const m of r(f).matchAll(/from '(\.{1,2}\/[^']+)'/g)) {
    const base = join(dirname(f), m[1]);
    const ok = ['', '.ts', '.tsx', '.css'].some((ext) => existsSync(join(ROOT, base + ext)));
    check(ok, `${f}: import '${m[1]}' does not resolve`);
  }
}

// 10. Database: everything the app and the edge function use exists in schema.sql, with row security
const sql = r('supabase/schema.sql');
const api = r('src/lib/api.ts');
const fn = r('supabase/functions/generate/index.ts');
const tables = new Set([...api.matchAll(/\.from\('(\w+)'\)/g), ...fn.matchAll(/\.from\('(\w+)'\)/g)].map((m) => m[1]));
for (const t of tables) {
  check(new RegExp(`create table if not exists public\\.${t}\\b`).test(sql), `schema.sql: table ${t} is used but not created`);
  check(new RegExp(`alter table public\\.${t} enable row level security`).test(sql), `schema.sql: row security not enabled on ${t}`);
  check(new RegExp(`grant [a-z, ]+ on table public\\.${t} to authenticated`).test(sql), `schema.sql: signed-in users are never granted access to ${t} (new Supabase projects don't grant it automatically)`);
}
check(/const dbErr = /.test(fn) && /const dbErr = /.test(api) && !/\$\{\w+Err\.message\}/.test(fn), 'database errors must be spelled out with dbErr() (count/HEAD errors have empty messages)');
for (const m of new Set([...api.matchAll(/\.rpc\('(\w+)'/g), ...fn.matchAll(/\.rpc\('(\w+)'/g)].map((x) => x[1])))
  check(new RegExp(`create or replace function public\\.${m}\\(`).test(sql), `schema.sql: function ${m}() is called but not created`);
const listingsDef = sql.slice(sql.indexOf('public.listings ('), sql.indexOf(');', sql.indexOf('public.listings (')));
const cols = (api.match(/const COLS = '([^']+)'/) || [])[1]?.split(',') ?? [];
check(cols.length > 5, 'api.ts: COLS list not found');
for (const c of cols) check(new RegExp(`\\n\\s+${c}\\s`).test(listingsDef) || new RegExp(`alter table public\\.listings add column if not exists ${c}\\s`).test(sql), `schema.sql: listings.${c} is read by the app but the column does not exist`);
const patchKeys = ((api.match(/ListingPatch = Partial<Pick<ListingRow, ([^>]+)>>/) || [])[1] ?? '').match(/'(\w+)'/g)?.map((s) => s.slice(1, -1)) ?? [];
check(patchKeys.length > 5, 'api.ts: ListingPatch keys not found');
for (const c of patchKeys) check(cols.includes(c), `ListingPatch.${c} is not in COLS`);
const listingTs = r('supabase/functions/generate/listing.ts');
for (const k of ['kind', 'title', 'description', 'details', 'price_low', 'price_high', 'price_note', 'checks'])
  check(cols.includes(k) && listingTs.includes(`${k}:`), `AI listing field ${k} is not saved to the database`);
const bucket = (r('src/config.ts').match(/PHOTO_BUCKET = '([^']+)'/) || [])[1];
check(!!bucket && sql.includes(`values ('${bucket}'`), `schema.sql: storage bucket '${bucket}' not created`);
check(sql.includes(`bucket_id = '${bucket}' and (storage.foldername(name))[1]`), 'photo bucket must only let people reach their own folder');
check(/\$\{row\.user_id\}\/\$\{row\.id\}\//.test(api), 'photos must be uploaded into the user\'s own folder (matches the storage policy)');

// 11. AI function: key stays on the server, approval and limits enforced, real errors passed through
check(fn.includes("Deno.env.get('ANTHROPIC_API_KEY')"), 'edge function must read the key from the ANTHROPIC_API_KEY secret');
check(/rpc\('is_allowed'\)/.test(fn) && /fail\(403/.test(fn), 'edge function must refuse accounts that are not approved');
check(/DAILY_LIMIT/.test(fn) && /fail\(429/.test(fn), 'edge function must enforce the daily limit');
check(!/tool_choice: \{ type: '(tool|any)'/.test(fn), "edge function must not force tool_choice 'tool'/'any' (current Claude models reject it with HTTP 400)");
check(/tools: \[LISTING_TOOL\]/.test(fn) && /ALWAYS deliver the listing by calling the save_listing tool/.test(listingTs), 'edge function must offer save_listing and the prompt must require calling it');
check(/max_tokens: (\d{4,})/.test(fn) && Number(fn.match(/max_tokens: (\d+)/)[1]) >= 4000, 'max_tokens must leave room for model thinking (>= 4000)');
check(/Claude API error \(HTTP/.test(fn) && /m\?\.message/.test(fn), 'edge function must pass the real Claude API error back');
check(/j\.error \|\| j\.message/.test(api), 'app must show the server\'s real error message');
check(/'Access-Control-Allow-Origin': '\*'/.test(fn) && /req\.method === 'OPTIONS'/.test(fn), 'edge function must answer CORS (browser and app:// origins)');
for (const f of files.filter((f) => !f.startsWith('node_modules') && /\.(ts|tsx|js|cjs|mjs|json|txt|md|yml|sql|html)$/.test(f) && f !== 'tools/audit.mjs')) {
  const t = r(f);
  check(!/sk-ant-[A-Za-z0-9_-]{10,}/.test(t), `${f}: contains what looks like a Claude API key — remove it`);
  check(!/service_role|sb_secret_/.test(t) || f === 'supabase/schema.sql', `${f}: contains a Supabase secret key reference — only the publishable key belongs in the app`);
}
check(/sb_publishable_/.test(r('src/config.ts')), 'config.ts must use the publishable key');
check(/fixes swapped prices|cleanListing/.test(r('tests/listing.test.ts')), 'tests for the AI output cleanup are missing');

// 12a. Sign-in works with iPhone Passwords / Keychain, and forgotten passwords have a way out
const signin = r('src/components/SignIn.tsx');
check(/autoComplete="username"/.test(signin) && /autoComplete="current-password"/.test(signin), 'sign-in fields need autocomplete username/current-password so iPhone can fill saved passwords');
check(/Forgot your password\?/.test(signin), 'sign-in screen must say what to do about a forgotten password');
check(/admin_set_password/.test(api) && /create or replace function public\.admin_set_password/.test(sql) && /if not public\.is_admin\(\)/.test(sql), 'admin password reset must exist and check is_admin()');
check(/adminSetPassword/.test(r('src/components/Settings.tsx')), 'admin password reset is not reachable in Settings');

// 12. iPhone web app
check(r('index.html').includes('manifest.webmanifest') && existsSync(join(ROOT, 'public/manifest.webmanifest')), 'web app manifest not linked');
check(r('index.html').includes('apple-touch-icon') && existsSync(join(ROOT, 'public/apple-touch-icon.png')), 'Home Screen icon missing');
check(r('public/sw.js').includes('__LISTR_FILES__') && r('vite.config.ts').includes('__LISTR_FILES__'), 'service worker file list is not injected at build');
check(r('src/main.tsx').includes('serviceWorker.register'), 'service worker is never registered');
check(/--base=\/listr\//.test(pkg.scripts['build:web']) && r('src/config.ts').includes("'https://stevenmelin.github.io/listr/'"), 'web build base path and WEB_APP_URL disagree');
check(/\.list \{[^}]*grid-template-columns: minmax\(0, 1fr\)/.test(r('src/styles.css')), 'history list must not grow wider than the screen (long titles push the status badge off-screen)');
check(/font-size: 16px/.test(r('src/styles.css')), 'inputs must be 16px or iPhone zooms in on every tap');
check(/accept="image\/\*" multiple/.test(r('src/components/NewListing.tsx')), 'photo picker must allow several photos');
const lv = r('src/components/ListingView.tsx');
check(/accept="image\/\*" multiple/.test(lv) && /addPhotos\(/.test(lv) && /removePhoto\(/.test(lv), 'a saved listing must let you add and remove photos');
check(/loadImages\(db, row\.photo_paths\)/.test(fn), 'the server must read ALL of the listing\'s saved photos (including ones added later)');
check(/download\(fullPhotoPath\(p\)\)/.test(fn) && /upload\(fullPhotoPath\(path\), photos\[i\]\.full/.test(api), 'full-quality photo copies must be uploaded and preferred by the server');

// 11b. Writing survives switching apps: server works in the background and records progress on the listing
check(/EdgeRuntime\.waitUntil\(job\)/.test(fn) && /json\(\{ status: 'started' \}, 202\)/.test(fn), 'the server must answer right away and keep writing in the background');
check(/gen_state: 'done'/.test(fn) && /gen_state: 'error', gen_error: msg\(e\)/.test(fn), 'the server must record success and the real failure on the listing');
check(/STALE_WORKING_MS/.test(fn) && /'already-working'/.test(fn), 'a second request while writing must not start a duplicate');
check(!/images: photos\.map/.test(api) && !/images:/.test(r('src/lib/jobs.ts')), 'the app must not send photos in the write request (the server reads them from storage)');
const app = r('src/App.tsx');
check(/OPEN_KEY/.test(app) && /localStorage\.setItem\(OPEN_KEY/.test(app), 'the open listing must be remembered so it reopens after iPhone reloads the app');
check(/visibilitychange/.test(lv) && /getListing\(row\.id\)/.test(lv) && /setInterval/.test(lv), 'the listing screen must keep checking on a listing being written, and re-check when the app comes back');
check(/ConnectionLost/.test(r('src/lib/jobs.ts')) && /getListing\(row\.id\)/.test(r('src/lib/jobs.ts')), 'a dropped connection must check whether the server got the request before reporting failure');
check(/void runCreate\(/.test(r('src/components/NewListing.tsx')) && /from '\.\.\/lib\/jobs\.ts'/.test(r('src/components/NewListing.tsx')), 'new listings must be started by the job runner (outside the screen) so leaving the screen doesn\'t cancel it');
check(/Try again/.test(lv) && /retry\(\)/.test(lv), 'a failed or interrupted write must offer Try again');
check(/MAX_IMAGES - row\.photo_paths\.length/.test(lv), 'adding photos to a listing must respect the photo limit');
check(/photo_paths: \[\.\.\.row\.photo_paths, \.\.\.paths\]/.test(api), 'added photos must be appended to the listing, not replace it');

// 13. Workflow
const wf = r('.github/workflows/build.yml');
for (const m of wf.matchAll(/"((?:mac|windows)\/[^"]+\.(?:command|bat))"/g)) check(existsSync(join(ROOT, m[1])), `workflow references missing ${m[1]}`);
check(/node tools\/audit\.mjs/.test(wf), 'workflow must run the static audit');
check(/deno check supabase\/functions\/generate\/index\.ts/.test(wf), 'workflow must type-check the server function with deno');
check(!/upload-artifact|upload-pages-artifact/.test(wf), 'workflow must not use Actions artifacts (account storage quota) - upload to the release instead');
check(/gh release upload[^\n]*Windows-Setup\.exe/.test(wf) && /gh release upload[^\n]*Mac\.dmg/.test(wf), 'workflow must attach both installers to the release');
check(/push -qf [^\n]*gh-pages/.test(wf) && /npm run build:web/.test(wf), 'workflow must publish the iPhone web app to gh-pages');

if (problems.length) {
  console.error(`AUDIT FAILED: ${problems.length} problem(s) out of ${checks} checks:\n`);
  for (const p of problems) console.error(` - ${p}`);
  process.exit(1);
}
console.log(`Audit passed: ${checks} checks.`);
