import { lookup } from 'node:dns/promises';
import { connect, isIP, type Socket } from 'node:net';
import { isProviderAddress, isPublicAddress, normalizeAddress } from './address';

export type RefusalReason = 'private-address' | 'provider-address' | 'port' | 'not-found' | 'unreachable' | 'system-proxy';

export class Refusal extends Error {
  constructor(
    readonly reason: RefusalReason,
    readonly server: string | null = null,
  ) {
    super(reason);
  }
}

export type UpstreamProxy = { host: string; port: number } | 'direct' | 'unsupported';

export interface DialerOptions {
  resolve?: (host: string) => Promise<string[]>;
  isAllowed?: (address: string, port: number) => boolean;
  isProvider?: (address: string, port: number) => boolean;
  findUpstream?: (host: string, port: number) => Promise<UpstreamProxy>;
}

const CONNECT_TIMEOUT = 10_000;
const LOOKUP_TIMEOUT = 10_000;

async function systemLookup(host: string): Promise<string[]> {
  const found = await lookup(host, { all: true, order: 'ipv4first' });
  return found.map(({ address }) => address);
}

const isWebPort = (port: number): boolean => port === 80 || port === 443 || (port >= 1024 && port <= 65535);

function openSocket(host: string, port: number): Promise<Socket> {
  return new Promise((done, fail) => {
    const socket = connect({ host, port, autoSelectFamily: false });
    const onError = () => {
      socket.destroy();
      fail(new Refusal('unreachable'));
    };
    socket.setTimeout(CONNECT_TIMEOUT, onError);
    socket.once('error', onError);
    socket.once('connect', () => {
      socket.setTimeout(0);
      socket.off('error', onError);
      socket.setNoDelay(true);
      done(socket);
    });
  });
}

function tunnel(socket: Socket, target: string): Promise<Socket> {
  return new Promise((done, fail) => {
    let received = Buffer.alloc(0);
    const stop = () => {
      socket.destroy();
      fail(new Refusal('system-proxy'));
    };
    const onData = (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      const end = received.indexOf('\r\n\r\n');
      if (end === -1) {
        if (received.length > 16_384) stop();
        return;
      }
      if (!/^HTTP\/1\.[01] 200[ \r]/.test(received.toString('latin1', 0, end + 2))) return stop();
      socket.off('data', onData);
      socket.off('error', stop);
      socket.off('close', stop);
      socket.setTimeout(0);
      socket.pause();
      const rest = received.subarray(end + 4);
      if (rest.length > 0) socket.unshift(rest);
      done(socket);
    };
    socket.setTimeout(CONNECT_TIMEOUT, stop);
    socket.on('data', onData);
    socket.once('error', stop);
    socket.once('close', stop);
    socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
  });
}

export class Dialer {
  private readonly resolve: (host: string) => Promise<string[]>;
  private readonly isAllowed: (address: string, port: number) => boolean;
  private readonly isProvider: (address: string, port: number) => boolean;
  private readonly findUpstream: (host: string, port: number) => Promise<UpstreamProxy>;

  constructor(private readonly options: DialerOptions = {}) {
    this.resolve = options.resolve ?? systemLookup;
    this.isAllowed = options.isAllowed ?? isPublicAddress;
    this.isProvider = options.isProvider ?? isProviderAddress;
    this.findUpstream = options.findUpstream ?? (async () => 'direct');
  }

  withProvider(): Dialer {
    return new Dialer({
      ...this.options,
      isAllowed: (address, port) => this.isAllowed(address, port) || this.isProvider(address, port),
      isProvider: () => false,
    });
  }

  async findProviderServer(host: string, port: number): Promise<string | null> {
    try {
      await this.check(host, port);
      return null;
    } catch (error) {
      if (error instanceof Refusal && error.reason === 'provider-address') return error.server;
      throw error;
    }
  }

  async open(host: string, port: number): Promise<Socket> {
    if (!isWebPort(port)) throw new Refusal('port');
    const addresses = await this.check(host, port);
    const upstream = await this.findUpstream(host, port).catch((): UpstreamProxy => 'unsupported');
    if (upstream === 'unsupported') throw new Refusal('system-proxy');

    if (upstream !== 'direct') {
      const address = addresses[0]!;
      const target = isIP(address) === 6 ? `[${address}]:${port}` : `${address}:${port}`;
      const socket = await openSocket(upstream.host, upstream.port).catch(() => {
        throw new Refusal('system-proxy');
      });
      return tunnel(socket, target);
    }

    for (const address of addresses.slice(0, 4)) {
      const socket = await openSocket(address, port).catch(() => null);
      if (!socket) continue;
      const reached = normalizeAddress(socket.remoteAddress ?? '');
      if (reached !== null && this.isAllowed(reached, port)) return socket;
      socket.destroy();
      throw new Refusal('private-address');
    }
    throw new Refusal('unreachable');
  }

  private async check(host: string, port: number): Promise<string[]> {
    const name = host.replace(/^\[(.*)\]$/, '$1');
    let found: string[];
    if (isIP(name)) {
      found = [name];
    } else {
      if (!/^[a-z0-9_.-]{1,253}$/i.test(name)) throw new Refusal('not-found');
      let timer: NodeJS.Timeout | undefined;
      const expired = new Promise<never>((_done, fail) => {
        timer = setTimeout(() => fail(new Refusal('not-found')), LOOKUP_TIMEOUT);
      });
      try {
        found = await Promise.race([this.resolve(name), expired]);
      } catch {
        throw new Refusal('not-found');
      } finally {
        clearTimeout(timer);
      }
    }
    if (found.length === 0) throw new Refusal('not-found');
    const addresses = found.map((address) => normalizeAddress(address));
    const refused = addresses.filter((address) => address === null || !this.isAllowed(address, port));
    if (refused.length === 0) return addresses as string[];
    if (refused.every((address) => address !== null && this.isProvider(address, port))) {
      throw new Refusal('provider-address', name === refused[0] ? name : `${name} (${refused[0]})`);
    }
    throw new Refusal('private-address');
  }
}
