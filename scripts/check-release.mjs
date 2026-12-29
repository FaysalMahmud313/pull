import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'electron-builder';
import config from '../electron-builder.config.mjs';
import { buildApp } from './build.mjs';
import { fingerprint } from './fingerprint.mjs';
import { toolsAreVerified } from './fetch-tools.mjs';

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, 'dist', 'win-unpacked');
const exe = join(app, `${config.productName}.exe`);
const asar = join(app, 'resources', 'app.asar');
const temp = await mkdtemp(join(tmpdir(), 'pull-release-check-'));
const results = [];
const record = (name, passed, detail = '') => results.push({ name, passed: Boolean(passed), detail: String(detail) });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const FUSES = [
  ['Run as Node is off', 0, '0'],
  ['Cookie encryption is on', 1, '1'],
  ['NODE_OPTIONS is off', 2, '0'],
  ['Command-line inspection is off', 3, '0'],
  ['ASAR integrity is on', 4, '1'],
  ['Loading only from ASAR is on', 5, '1'],
  ['Extra file:// privileges are off', 7, '0'],
];

function freePort() {
  return new Promise((done, fail) => {
    const server = createServer().once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

const reachable = (port) =>
  new Promise((done) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => done(true) || socket.destroy());
    socket.once('error', () => done(false));
  });

async function readTitle(pid) {
  const query = `(Get-Process -Id ${pid}).MainWindowTitle`;
  return (await run('powershell', ['-NoProfile', '-Command', query]).catch(() => ({ stdout: '' }))).stdout.trim();
}

async function launch(name, { args = [], env = {}, port = null, seconds = 6, untilTitle = false } = {}) {
  const cleanEnv = { ...process.env, ...env };
  if (!('ELECTRON_RUN_AS_NODE' in env)) delete cleanEnv.ELECTRON_RUN_AS_NODE;
  const profile = join(temp, name);
  const child = spawn(exe, [...args, `--user-data-dir=${profile}`], { env: cleanEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (data) => (output += data));
  child.stderr.on('data', (data) => (output += data));
  let exited = false;
  let code = null;
  child.once('exit', (value) => {
    exited = true;
    code = value;
  });
  child.once('error', (error) => {
    exited = true;
    code = error.code;
  });
  const started = Date.now();
  let portOpened = false;
  let title = '';
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end && !exited) {
    if (port !== null) portOpened ||= await reachable(port);
    await wait(100);
    if (untilTitle && Date.now() - started > 3000 && (await readTitle(child.pid)) !== '') break;
  }
  if (!exited) {
    title = await readTitle(child.pid);
    await run('taskkill', ['/pid', String(child.pid), '/T', '/F']).catch(() => undefined);
  }
  return { exited, code, portOpened, title, output, ms: Date.now() - started };
}

const exists = (file) => readFile(file).then(() => true, () => false);

try {
  await rm(join(root, 'dist', 'checked.json'), { force: true });
  await rm(app, { recursive: true, force: true });
  await buildApp('release');
  await build({ config, projectDir: root, dir: true, win: ['dir'], x64: true, publish: 'never' });

  const binary = await readFile(exe);
  const sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
  const at = binary.indexOf(sentinel);
  record('Fuse block is found once', at > 0 && binary.indexOf(sentinel, at + 1) === -1);
  const wire = binary.subarray(at + sentinel.length + 2).toString('latin1');
  for (const [name, index, expected] of FUSES) record(name, wire[index] === expected, `value ${wire[index]}`);

  const archive = await readFile(asar);
  const headerText = archive.subarray(16, 16 + archive.readUInt32LE(12)).toString('utf8');
  const header = JSON.parse(headerText);
  const files = [];
  const list = (node, path) => {
    for (const [name, entry] of Object.entries(node.files)) {
      if (entry.files) list(entry, `${path}${name}/`);
      else files.push({ path: `${path}${name}`, entry });
    }
  };
  list(header, '');
  const base = 8 + archive.readUInt32LE(4);
  const contents = ({ entry }) =>
    archive.subarray(base + Number(entry.offset), base + Number(entry.offset) + entry.size).toString('utf8');
  const find = (path) => contents(files.find((file) => file.path === path));
  const paths = files.map(({ path }) => path);
  record('Only release files are packaged', paths.every((p) => p === 'package.json' || p.startsWith('out/release/')), `${paths.length} files`);
  record('Package is marked as a release', JSON.parse(find('out/release/build.json')).kind === 'release');
  record('Animation page is left out', !files.some((f) => /animation\//.test(f.path) || contents(f).includes('Sample controls')));
  const main = find('out/release/main.cjs');
  for (const setting of ['contextIsolation: true', 'sandbox: true', 'nodeIntegration: false', 'webSecurity: true', 'webviewTag: false', 'BUILD_KIND = "release"', 'devTools: BUILD_KIND === "dev"']) {
    record(`Packaged setting ${setting}`, main.includes(setting));
  }
  record('Licence texts are included', (await readdir(join(app, 'resources', 'licences'))).length === (await readdir(join(root, 'licences'))).length);
  const browser = join(app, 'resources', 'browser');
  const extension = JSON.parse(await readFile(join(browser, 'extension', 'manifest.json'), 'utf8'));
  const host = JSON.parse(await readFile(join(browser, 'host.json'), 'utf8'));
  const { extension: fixed } = JSON.parse(await readFile(join(root, 'app.config.json'), 'utf8'));
  record('Extension asks only for the allowed permissions', extension.permissions.join() === 'nativeMessaging,contextMenus,activeTab' && !extension.host_permissions && !extension.content_scripts, extension.permissions.join());
  record('Link helper accepts only the fixed extension', host.allowed_origins.join() === `chrome-extension://${fixed.id}/` && extension.key === fixed.key);
  record('Link helper is the only program next to it', (await readdir(browser)).sort().join() === 'extension,host.json,pull-link.exe');
  record('Test settings are left out', !main.includes('PULL_TEST'));
  record('Packaged tools match their pinned checksums', await toolsAreVerified(join(app, 'resources', 'tools')));
  const digest = createHash('sha256').update(headerText).digest('hex');
  record('Executable holds the checksum of the packaged code', binary.includes(digest));

  const evil = join(temp, 'evil.cjs');
  const marker = join(temp, 'marker.txt');
  await writeFile(evil, `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`);
  await launch('warm-up', { seconds: 20, untilTitle: true });
  const [inspectPort, debugPort, slashPort] = [await freePort(), await freePort(), await freePort()];
  const [normal, inspected, debugged, slashDebugged, asNode, unsandboxed] = await Promise.all([
    launch('normal'),
    launch('inspect', { args: [`--inspect=${inspectPort}`], port: inspectPort }),
    launch('debug', { args: [`--remote-debugging-port=${debugPort}`], port: debugPort }),
    launch('slash', { args: [`/Remote-Debugging-Port=${slashPort}`], port: slashPort }),
    launch('node', { args: [evil], env: { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: `--require "${evil.replaceAll('\\', '/')}"` } }),
    launch('nosandbox', { args: ['--no-sandbox'] }),
  ]);
  record('Release opens its window', !normal.exited && normal.title === config.productName, normal.title);
  const opened = !normal.exited && normal.title === config.productName;
  const refused = (attempt) => opened && attempt.exited && attempt.code === 1 && !attempt.portOpened;
  record('Inspection port stays closed while the app runs', !inspected.exited && inspected.title === config.productName && !inspected.portOpened);
  record('Remote debugging is refused', refused(debugged), `${debugged.exited ? 'exited' : 'still running'}, code ${debugged.code}, ${debugged.ms} ms`);
  record('Remote debugging in Windows style is refused', refused(slashDebugged), `${slashDebugged.exited ? 'exited' : 'still running'}, code ${slashDebugged.code}, ${slashDebugged.ms} ms`);
  record('Starting without a sandbox is refused', refused(unsandboxed), `${unsandboxed.exited ? 'exited' : 'still running'}, code ${unsandboxed.code}, ${unsandboxed.ms} ms`);
  record('Run as Node and NODE_OPTIONS run nothing', !asNode.exited && asNode.title === config.productName && !(await exists(marker)), 'opened normally instead');

  const backup = join(temp, 'app.asar');
  await copyFile(asar, backup);
  try {
    const changed = Buffer.from(archive);
    const position = changed.indexOf('contextIsolation: true');
    changed.write('contextIsolation: null', position);
    await writeFile(asar, changed);
    const tampered = await launch('tampered');
    record('Changed code is refused', opened && tampered.exited && tampered.output.includes('ASAR Integrity Violation'), tampered.output.trim().slice(0, 24));

    await rename(asar, `${asar}.off`);
    const loose = join(app, 'resources', 'app');
    await mkdir(loose);
    await writeFile(join(loose, 'package.json'), '{"main":"main.cjs"}');
    await copyFile(evil, join(loose, 'main.cjs'));
    const outside = await launch('loose', { seconds: 3 });
    record('Code outside the ASAR does not run', opened && !(await exists(marker)), `exit ${outside.code}`);
    await rm(loose, { recursive: true });
    await rm(`${asar}.off`);
  } finally {
    await copyFile(backup, asar);
  }
  const restored = await launch('restored', { seconds: 4 });
  record('The untouched release opens again afterwards', !restored.exited && restored.title === config.productName);
} finally {
  await wait(500);
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

for (const { name, passed, detail } of results) console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`);
const failed = results.filter(({ passed }) => !passed).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
const passed = failed === 0 && results.length > 0;
if (passed) await writeFile(join(root, 'dist', 'checked.json'), JSON.stringify(await fingerprint(app)));
process.exit(passed ? 0 : 1);
