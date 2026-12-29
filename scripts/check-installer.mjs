import { execFile, spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import config from '../electron-builder.config.mjs';
import { fingerprint } from './fingerprint.mjs';

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const name = config.productName;
const installer = join(root, `${name}-Setup-${version}.exe`);
const shortcut = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${name}.lnk`);
const profile = join(process.env.APPDATA, name);
const usual = join(process.env.LOCALAPPDATA, 'Programs', name.toLowerCase());
const chromeKey = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${config.appId}`;
const results = [];
const record = (title, passed, detail = '') => results.push({ title, passed: Boolean(passed), detail });
const exists = (path) => access(path).then(() => true, () => false);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const powershell = async (script) => (await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script])).stdout.trim();

const inRegistry = (key) => run('reg', ['query', key]).then(() => true, () => false);
const sizeOnDisk = async (folder) =>
  Number(
    await powershell(`Add-Type -Namespace W -Name K -MemberDefinition '[DllImport("kernel32.dll",CharSet=CharSet.Unicode)] public static extern uint GetCompressedFileSizeW(string f, out uint h);'; $sum = 0; Get-ChildItem -LiteralPath '${folder}' -Recurse -File | ForEach-Object { $high = 0; $sum += [W.K]::GetCompressedFileSizeW($_.FullName, [ref]$high) }; $sum`),
  );

const entries = (hive) =>
  powershell(
    `@(Get-ItemProperty '${hive}:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '${name} *' -and $_.UninstallString -like '*Uninstall ${name}.exe*' }).Count`,
  ).then(Number);
const desktop = join(await powershell("[Environment]::GetFolderPath('Desktop')"), `${name}.lnk`);

if ((await entries('HKCU')) + (await entries('HKLM')) > 0 || (await exists(shortcut)) || (await exists(desktop)) || (await exists(usual)) || (await inRegistry(chromeKey))) {
  throw new Error(`${name} is already installed here, so this check stopped before changing anything.`);
}

const binary = await readFile(installer);
const levels = [...binary.toString('latin1').matchAll(/requestedExecutionLevel\s+level="(\w+)"/g)].map((match) => match[1]);
record('Installer never asks for administrator rights', levels.length > 0 && levels.every((level) => level === 'asInvoker'), levels.join());
record('Installer is not signed, so SmartScreen may warn', (await powershell(`(Get-AuthenticodeSignature '${installer}').Status`)) === 'NotSigned');

const hadProfile = await exists(profile);
const temp = await mkdtemp(join(tmpdir(), 'pull-install-'));
const target = join(temp, 'My apps', name);
const install = async () => {
  const child = spawn(installer, ['/S', `/D=${target}`], { windowsVerbatimArguments: true, stdio: 'ignore' });
  return new Promise((done, fail) => child.once('error', fail).once('exit', done));
};
try {
  record('Installs silently', (await install()) === 0);
  const checked = JSON.parse(await readFile(join(root, 'dist', 'checked.json'), 'utf8'));
  const installed = await fingerprint(target);
  const extra = Object.keys(installed).filter((file) => !(file in checked));
  for (const file of extra) delete installed[file];
  record('Installed files are exactly the checked release', isDeepStrictEqual(installed, checked), `${Object.keys(checked).length} files`);
  record('Adds only its uninstaller', extra.every((file) => file === `Uninstall ${name}.exe` || file === 'uninstallerIcon.ico'), extra.join());
  record('Is listed for this user only', (await entries('HKCU')) === 1 && (await entries('HKLM')) === 0);
  record('Adds its shortcuts', (await exists(shortcut)) && (await exists(desktop)));

  record('Does not connect to Chrome by itself', !(await inRegistry(chromeKey)));
  const used = await sizeOnDisk(target);
  record('Takes less than 350 MB', used < 350_000_000, `${Math.round(used / 1_000_000)} MB on disk`);

  const child = spawn(join(target, `${name}.exe`), [`--user-data-dir=${join(temp, 'profile')}`], { stdio: 'ignore' });
  let title = '';
  for (let turn = 0; turn < 60 && title === ''; turn++) {
    await wait(500);
    title = await powershell(`(Get-Process -Id ${child.pid} -ErrorAction SilentlyContinue).MainWindowTitle`).catch(() => '');
  }
  record('The installed app opens', title === name, title);
  await run('taskkill', ['/PID', String(child.pid)]).catch(() => undefined);
  for (let turn = 0; turn < 30 && child.exitCode === null; turn++) await wait(500);
  record('The installed app closes by itself when asked', child.exitCode === 0, `code ${child.exitCode}`);
  if (child.exitCode === null) await run('taskkill', ['/PID', String(child.pid), '/T', '/F']).catch(() => undefined);

  await run('reg', ['add', chromeKey, '/ve', '/t', 'REG_SZ', '/d', join(target, 'resources', 'browser', 'host.json'), '/f']);
  record('Installs again over itself', (await install()) === 0 && (await entries('HKCU')) === 1);
  record('An update keeps the Chrome connection', await inRegistry(chromeKey));
} finally {
  const uninstaller = join(target, `Uninstall ${name}.exe`);
  if (await exists(uninstaller)) await run(uninstaller, ['/S', '/currentuser']);
  for (let turn = 0; turn < 60 && (await exists(target)); turn++) await wait(500);
}
record('Uninstalling removes the app', !(await exists(target)));
record('Uninstalling removes the entry and shortcuts', (await entries('HKCU')) === 0 && !(await exists(shortcut)) && !(await exists(desktop)));
record('Uninstalling disconnects Chrome', !(await inRegistry(chromeKey)));
await run('reg', ['delete', chromeKey, '/f']).catch(() => undefined);
record('Nothing else was changed', (await exists(profile)) === hadProfile && !(await exists(usual)));
await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });

for (const { title, passed, detail } of results) console.log(`${passed ? 'PASS' : 'FAIL'}  ${title}${detail ? ` (${detail})` : ''}`);
process.exit(results.every(({ passed }) => passed) ? 0 : 1);
