import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { Dialer, Refusal, type RefusalReason } from './dialer';
import { flow, Throttle } from './throttle';

const MAX_CONNECTIONS = 128;
const IDLE_TIMEOUT = 120_000;
const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

export function parseTarget(authority: string): { host: string; port: number } | null {
  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9_.-]+):(\d{1,5})$/i.exec(authority);
  if (!match) return null;
  const port = Number(match[2]);
  return port >= 1 && port <= 65535 ? { host: match[1]!, port } : null;
}

function forwardedHeaders(headers: IncomingMessage['headers']): Record<string, string | string[]> {
  const named = new Set(
    String(headers.connection ?? '')
      .split(',')
      .map((name) => name.trim().toLowerCase()),
  );
  const kept: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !HOP_HEADERS.has(name) && !named.has(name)) kept[name] = value;
  }
  return kept;
}

export class NetworkFilter {
  private readonly password = randomBytes(32).toString('hex');
  private readonly sockets = new Set<Duplex>();
  private readonly users = new Map<string, { refusal: Refusal | null; limited: boolean; dialer: Dialer }>();
  readonly throttle = new Throttle();
  private readonly server: Server;
  private port = 0;

  constructor(private readonly dialer: Dialer) {
    this.server = createServer({ maxHeaderSize: 32_768, requestTimeout: 0, headersTimeout: 15_000 });
    this.server.maxConnections = MAX_CONNECTIONS;
    this.server.on('connection', (socket) => this.track(socket));
    this.server.on('clientError', (_error, socket) => socket.destroy());
    this.server.on('upgrade', (_message, socket) => socket.destroy());
    this.server.on('connect', (message, socket, head) => void this.connectTunnel(message, socket, head));
    this.server.on('request', (message, response) => void this.forward(message, response));
  }

  async start(): Promise<void> {
    await new Promise<void>((done, fail) => {
      this.server.once('error', fail);
      this.server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
        this.server.off('error', fail);
        done();
      });
    });
    this.port = (this.server.address() as AddressInfo).port;
  }

  stop(): void {
    this.server.close();
    for (const socket of this.sockets) socket.destroy();
    this.users.clear();
  }

  get isRunning(): boolean {
    return this.server.listening;
  }

  addUser(user: string, { limited = true, provider = false } = {}): string {
    if (!/^[a-z0-9-]{1,64}$/.test(user)) throw new Error('Invalid filter user');
    this.users.set(user, { refusal: null, limited, dialer: provider ? this.dialer.withProvider() : this.dialer });
    return `http://${user}:${this.password}@127.0.0.1:${this.port}`;
  }

  removeUser(user: string): void {
    this.users.delete(user);
  }

  refusalFor(user: string): RefusalReason | null {
    return this.refusal(user)?.reason ?? null;
  }

  refusal(user: string): Refusal | null {
    return this.users.get(user)?.refusal ?? null;
  }

  private track(socket: Duplex): void {
    this.sockets.add(socket);
    socket.once('close', () => this.sockets.delete(socket));
  }

  private authenticate(message: IncomingMessage): string | null {
    const encoded = /^Basic ([A-Za-z0-9+/=]{1,512})$/i.exec(message.headers['proxy-authorization'] ?? '')?.[1];
    if (!encoded) return null;
    const [user = '', password = ''] = Buffer.from(encoded, 'base64').toString('latin1').split(':', 2);
    const given = Buffer.from(password.padEnd(this.password.length).slice(0, this.password.length));
    const correct = timingSafeEqual(given, Buffer.from(this.password));
    return correct && password.length === this.password.length && this.users.has(user) ? user : null;
  }

  private remember(user: string, error: unknown): void {
    const known = this.users.get(user);
    if (error instanceof Refusal && known) known.refusal = error;
  }

  private throttleFor(user: string): Throttle | null {
    return this.users.get(user)?.limited ? this.throttle : null;
  }

  connect(user: string, host: string, port: number): Promise<Socket> {
    return this.open(user, host, port).catch((error: unknown) => {
      this.remember(user, error);
      throw error;
    });
  }

  private async open(user: string, host: string, port: number): Promise<Socket> {
    const known = this.users.get(user);
    if (!known) throw new Refusal('unreachable');
    const socket = await known.dialer.open(host, port);
    if (!this.server.listening || this.users.get(user) !== known) {
      socket.destroy();
      throw new Refusal('unreachable');
    }
    this.track(socket);
    socket.setTimeout(IDLE_TIMEOUT, () => socket.destroy());
    return socket;
  }

  private async connectTunnel(message: IncomingMessage, client: Duplex, head: Buffer): Promise<void> {
    client.on('error', () => client.destroy());
    const user = this.authenticate(message);
    if (user === null) {
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="local"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    const target = parseTarget(message.url ?? '');
    if (!target) {
      client.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    try {
      const remote = await this.open(user, target.host, target.port);
      if (client.destroyed) {
        remote.destroy();
        return;
      }
      remote.on('error', () => client.destroy());
      remote.once('close', () => {
        if (!remote.readableEnded) client.destroy();
      });
      client.once('close', () => remote.destroy());
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) remote.write(head);
      client.pipe(remote);
      flow(remote, client, this.throttleFor(user), user);
    } catch (error) {
      this.remember(user, error);
      client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    }
  }

  private async forward(message: IncomingMessage, response: ServerResponse): Promise<void> {
    const refuse = (status: number, headers: Record<string, string> = {}) => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      response.writeHead(status, { ...headers, 'Content-Length': '0', Connection: 'close' }).end();
    };
    const user = this.authenticate(message);
    if (user === null) return refuse(407, { 'Proxy-Authenticate': 'Basic realm="local"' });

    let url: URL;
    try {
      url = new URL(message.url ?? '');
    } catch {
      return refuse(400);
    }
    if (url.protocol !== 'http:' || url.username || url.password) return refuse(400);

    try {
      const socket = await this.open(user, url.hostname, Number(url.port || 80));
      const outgoing = request({
        method: message.method,
        path: `${url.pathname}${url.search}`,
        headers: { ...forwardedHeaders(message.headers), host: url.host, connection: 'close' },
        createConnection: () => socket,
      });
      outgoing.on('socket', () => socket.resume());
      outgoing.on('error', () => refuse(502));
      response.once('close', () => {
        outgoing.destroy();
        socket.destroy();
      });
      outgoing.on('response', (incoming) => {
        response.writeHead(incoming.statusCode ?? 502, forwardedHeaders(incoming.headers));
        incoming.on('error', () => response.destroy());
        incoming.on('aborted', () => response.destroy());
        flow(incoming, response, this.throttleFor(user), user);
      });
      message.on('error', () => outgoing.destroy());
      message.pipe(outgoing);
    } catch (error) {
      this.remember(user, error);
      refuse(403);
    }
  }
}
