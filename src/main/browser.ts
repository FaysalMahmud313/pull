import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { APP_ID, APP_SLUG, MAX_LINK_LENGTH } from '../shared/config';
import { checkLink } from '../shared/link';
import { exactObject, oneOf, text } from './schema';

const run = promisify(execFile);
const MAX_MESSAGE = 16_384 + 66;
const MAX_CONNECTIONS = 4;
const WAIT_MS = 3000;
const PAUSE_MS = 500;
const KEY = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${APP_ID}`;

const readMessage = exactObject<{ type: 'link'; link: string }>({ type: oneOf(['link']), link: text(MAX_LINK_LENGTH) });

export class BrowserLink {
  private server: Server | null = null;
  private turn: Promise<void> = Promise.resolve();
  private last = 0;
  private readonly sockets = new Set<Socket>();

  constructor(
    private readonly record: string,
    private readonly onLink: (link: string) => void,
  ) {}

  set(enabled: boolean): Promise<void> {
    this.turn = this.turn.catch(() => undefined).then(() => (enabled ? this.open() : this.close()));
    return this.turn;
  }

  private async open(): Promise<void> {
    if (this.server) return;
    const name = `${APP_SLUG}-${randomBytes(16).toString('hex')}`;
    const password = randomBytes(32).toString('hex');
    const server = createServer((socket) => this.receive(socket, password));
    server.maxConnections = MAX_CONNECTIONS;
    server.on('error', () => undefined);
    await new Promise<void>((done, fail) => {
      server.once('error', fail);
      server.listen({ path: `\\\\.\\pipe\\${name}`, exclusive: true }, done);
    });
    this.server = server;
    await writeFile(this.record, `${name} ${password}`);
  }

  private async close(): Promise<void> {
    this.server?.close();
    this.server = null;
    for (const socket of this.sockets) socket.destroy();
    await rm(this.record, { force: true });
  }

  private receive(socket: Socket, password: string): void {
    this.sockets.add(socket);
    let received = Buffer.alloc(0);
    socket.setTimeout(WAIT_MS, () => socket.destroy());
    const limit = setTimeout(() => socket.destroy(), WAIT_MS);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      clearTimeout(limit);
      this.sockets.delete(socket);
    });
    const onData = (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      if (received.length > MAX_MESSAGE) return void socket.destroy();
      const end = received.indexOf(10);
      if (end === -1) return;
      socket.off('data', onData);
      if (end !== received.length - 1 || !this.isKnown(received, password)) return void socket.destroy();
      socket.end(this.accept(received.toString('utf8', password.length + 1, end)) ? 'ok\n' : 'refused\n');
    };
    socket.on('data', onData);
  }

  private isKnown(received: Buffer, password: string): boolean {
    const given = received.subarray(0, password.length);
    return given.length === password.length && timingSafeEqual(given, Buffer.from(password)) && received[password.length] === 32;
  }

  private accept(message: string): boolean {
    try {
      const check = checkLink(readMessage(JSON.parse(message)).link);
      if (!check.ok || Date.now() - this.last < PAUSE_MS) return false;
      this.last = Date.now();
      this.onLink(check.url);
      return true;
    } catch {
      return false;
    }
  }
}

export async function registerWithChrome(folder: string, enabled: boolean): Promise<void> {
  const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  const args = enabled ? ['add', KEY, '/ve', '/t', 'REG_SZ', '/d', join(folder, 'host.json'), '/f'] : ['delete', KEY, '/f'];
  await run(reg, args, { windowsHide: true }).catch((error: unknown) => {
    if (enabled) throw error;
  });
}
