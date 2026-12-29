import { request as httpRequest, type IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { checkLink } from '../../shared/link';
import { Refusal, type Dialer } from './dialer';

export class FetchFailure extends Error {
  constructor(
    readonly reason: 'timeout' | 'too-large' | 'redirects' | 'bad-link' | 'status' | 'network' | 'certificate',
    readonly status = 0,
  ) {
    super(reason);
  }
}

export const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

interface Limits {
  maxBytes: number;
  maxRedirects?: number;
  timeoutMs?: number;
  headersOnly?: boolean;
  isAllowed?: (url: URL) => boolean;
  signal?: AbortSignal;
}

export interface Fetched {
  url: string;
  contentType: string;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

export type Connect = (host: string, port: number) => Promise<Socket>;

async function openOnce(connect: Connect, url: URL, extra: Readonly<Record<string, string>>, signal: AbortSignal): Promise<IncomingMessage> {
  const secure = url.protocol === 'https:';
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  const raw = await connect(url.hostname, Number(url.port || (secure ? 443 : 80)));
  if (signal.aborted) {
    raw.destroy();
    throw new FetchFailure('timeout');
  }
  const onAbort = () => raw.destroy();
  signal.addEventListener('abort', onAbort, { once: true });
  raw.once('close', () => signal.removeEventListener('abort', onAbort));
  const socket = secure
    ? tlsConnect({ socket: raw, host, ...(/^[\d.]+$|:/.test(host) ? {} : { servername: host }), ALPNProtocols: ['http/1.1'] })
    : raw;
  if (secure) {
    await new Promise<void>((done, fail) => {
      socket.once('secureConnect', done);
      socket.once('error', () => fail(new FetchFailure('certificate')));
      socket.once('close', () => fail(new FetchFailure('network')));
    });
  }
  return new Promise((done, fail) => {
    const outgoing = httpRequest({
      method: 'GET',
      path: `${url.pathname}${url.search}`,
      headers: {
        host: url.host,
        'user-agent': USER_AGENT,
        accept: '*/*',
        'accept-encoding': 'identity',
        connection: 'close',
        ...extra,
      },
      createConnection: () => socket,
    });
    outgoing.once('error', () => fail(new FetchFailure('network')));
    outgoing.once('close', () => fail(new FetchFailure('network')));
    outgoing.once('response', done);
    outgoing.once('socket', () => socket.resume());
    outgoing.end();
  });
}

interface Opening {
  signal: AbortSignal;
  maxRedirects?: number;
  isAllowed?: ((url: URL) => boolean) | undefined;
  headers?: Readonly<Record<string, string>>;
}

export async function openLink(connect: Connect, link: string, { signal, maxRedirects = 5, isAllowed, headers = {} }: Opening): Promise<{ url: URL; response: IncomingMessage }> {
  let current = link;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = checkLink(current);
    if (!check.ok) throw new FetchFailure('bad-link');
    const url = new URL(check.url);
    if (isAllowed && !isAllowed(url)) throw new FetchFailure('bad-link');
    let response: IncomingMessage;
    try {
      response = await openOnce(connect, url, headers, signal);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      if (signal.aborted) throw new FetchFailure('timeout');
      throw error;
    }
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (status >= 300 && status < 400 && location) {
      response.destroy();
      try {
        current = new URL(location, url).href;
      } catch {
        throw new FetchFailure('bad-link');
      }
      continue;
    }
    if (status < 200 || status >= 300) {
      response.destroy();
      throw new FetchFailure('status', status);
    }
    return { url, response };
  }
  throw new FetchFailure('redirects');
}

export async function safeFetch(dialer: Dialer, link: string, limits: Limits): Promise<Fetched> {
  const signals = [AbortSignal.timeout(limits.timeoutMs ?? 15_000)];
  if (limits.signal) signals.push(limits.signal);
  const signal = AbortSignal.any(signals);
  const { url, response } = await openLink((host, port) => dialer.open(host, port), link, {
    signal,
    isAllowed: limits.isAllowed,
    ...(limits.maxRedirects === undefined ? {} : { maxRedirects: limits.maxRedirects }),
  });
  const contentType = String(response.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
  if (limits.headersOnly) {
    response.destroy();
    return { url: url.href, contentType, headers: response.headers, body: Buffer.alloc(0) };
  }
  if (Number(response.headers['content-length'] ?? 0) > limits.maxBytes) {
    response.destroy();
    throw new FetchFailure('too-large');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > limits.maxBytes) throw new FetchFailure('too-large');
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof FetchFailure) throw error;
    throw new FetchFailure(signal.aborted ? 'timeout' : 'network');
  }
  return { url: url.href, contentType, headers: response.headers, body: Buffer.concat(chunks) };
}
