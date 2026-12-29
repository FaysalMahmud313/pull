import { request } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { Dialer, type DialerOptions } from '../../src/main/net/dialer';
import { FetchFailure, safeFetch } from '../../src/main/net/fetch';
import { NetworkFilter } from '../../src/main/net/filter';
import { tcpServer, webServer, type TestServer } from './servers';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function site(...args: Parameters<typeof webServer>): Promise<TestServer> {
  const server = await webServer(...args);
  cleanups.push(server.close);
  return server;
}

async function filter(options: DialerOptions = {}) {
  const instance = new NetworkFilter(new Dialer(options));
  await instance.start();
  cleanups.push(() => instance.stop());
  const url = new URL(instance.addUser('job'));
  return { instance, url, port: Number(url.port), auth: `Basic ${Buffer.from(`${url.username}:${url.password}`).toString('base64')}` };
}

const allowOnly = (port: number): DialerOptions => ({
  resolve: async (host) => (host === 'media.test' ? ['127.0.0.1'] : host === 'inside.test' ? ['127.0.0.2'] : []),
  isAllowed: (address, target) => address === '127.0.0.1' && target === port,
});

function get(port: number, target: string, auth?: string): Promise<{ status: number; body: string; headers: NodeJS.Dict<string | string[]> }> {
  return new Promise((done, fail) => {
    const outgoing = request(
      { host: '127.0.0.1', port, path: target, headers: { host: 'x', ...(auth ? { 'proxy-authorization': auth } : {}) } },
      (response) => {
        let body = '';
        response.on('data', (chunk) => (body += chunk));
        response.on('end', () => done({ status: response.statusCode ?? 0, body, headers: response.headers }));
        response.on('error', fail);
      },
    );
    outgoing.on('error', fail);
    outgoing.end();
  });
}

function tunnel(port: number, target: string, auth: string): Promise<{ status: number; reply: string }> {
  return new Promise((done, fail) => {
    let text = '';
    const socket = connect(port, '127.0.0.1', () =>
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Authorization: ${auth}\r\n\r\nping`),
    );
    socket.on('data', (chunk) => {
      text += chunk;
      if (text.includes('pong')) socket.end();
    });
    socket.on('error', fail);
    socket.on('close', () => done({ status: Number(text.slice(9, 12)), reply: text.split('\r\n\r\n')[1] ?? '' }));
  });
}

describe('network filter', () => {
  it('listens on this PC only and uses a new password every time', async () => {
    const [first, second] = [await filter(), await filter()];
    expect(first.url.hostname).toBe('127.0.0.1');
    expect(first.url.password).toHaveLength(64);
    expect(first.url.password).not.toBe(second.url.password);
    const outside = Object.values(networkInterfaces())
      .flatMap((entries) => entries ?? [])
      .find(({ family, internal }) => family === 'IPv4' && !internal);
    if (outside) {
      const reached = await new Promise((done) => {
        const socket = connect({ host: outside.address, port: first.port, timeout: 1500 });
        socket.on('connect', () => done(true));
        socket.on('timeout', () => done(false));
        socket.on('error', () => done(false));
        cleanups.push(() => socket.destroy());
      });
      expect(reached).toBe(false);
    }
  });

  it('refuses a missing or wrong password', async () => {
    const server = await site((_request, response) => response.end('secret'));
    const { port, url, instance } = await filter(allowOnly(server.port));
    const target = `http://media.test:${server.port}/`;
    const basic = (text: string) => `Basic ${Buffer.from(text).toString('base64')}`;
    const attempts = [undefined, basic('job:wrong'), basic(`job:${'0'.repeat(64)}`), basic(`other:${url.password}`), basic(`job:${url.password}x`), 'Bearer x'];
    for (const attempt of attempts) expect((await get(port, target, attempt)).status).toBe(407);
    expect((await tunnel(port, `media.test:${server.port}`, basic('job:wrong'))).status).toBe(407);
    instance.removeUser('job');
    expect((await get(port, target, basic(`job:${url.password}`))).status).toBe(407);
    expect(server.connections()).toBe(0);
  });

  it('forwards allowed requests without leaking its password', async () => {
    let seen: NodeJS.Dict<string | string[]> = {};
    const server = await site((message, response) => {
      seen = message.headers;
      response.end('hello');
    });
    const { port, auth } = await filter(allowOnly(server.port));
    const answer = await get(port, `http://media.test:${server.port}/a?b=1`, auth);
    expect(answer).toMatchObject({ status: 200, body: 'hello' });
    expect(seen.host).toBe(`media.test:${server.port}`);
    expect(seen).not.toHaveProperty('proxy-authorization');
  });

  it('passes tunnels through untouched', async () => {
    const server = await tcpServer((socket) => socket.on('data', (data) => socket.write(`${data}`.replace('ping', 'pong'))));
    cleanups.push(server.close);
    const { port, auth } = await filter(allowOnly(server.port));
    expect(await tunnel(port, `media.test:${server.port}`, auth)).toEqual({ status: 200, reply: 'pong' });
  });

  it('blocks this PC and private networks however they are written', async () => {
    const server = await site((_request, response) => response.end('secret'));
    const { port, auth, instance } = await filter();
    const hosts = ['127.0.0.1', 'localhost', '127.1', '2130706433', '0x7f.0.0.1', '0177.0.0.1', '0.0.0.0', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]'];
    for (const host of hosts) {
      expect([400, 403]).toContain((await get(port, `http://${host}:${server.port}/`, auth)).status);
      expect([400, 403]).toContain((await tunnel(port, `${host}:${server.port}`, auth)).status);
    }
    expect(instance.refusalFor('job')).toBe('private-address');
    expect(server.connections()).toBe(0);
  }, 20_000);

  it('blocks a name when any of its addresses is private', async () => {
    const { port, auth, instance } = await filter({ resolve: async () => ['93.184.215.14', '192.168.1.1'] });
    expect((await get(port, 'http://mixed.test/', auth)).status).toBe(403);
    expect(instance.refusalFor('job')).toBe('private-address');
  });

  it('resolves once, so a changing name cannot switch to a private address', async () => {
    const server = await site((_request, response) => response.end('first'));
    let lookups = 0;
    const { port, auth } = await filter({
      ...allowOnly(server.port),
      resolve: async () => (++lookups === 1 ? ['127.0.0.1'] : ['127.0.0.2']),
    });
    expect((await get(port, `http://rebind.test:${server.port}/`, auth)).body).toBe('first');
    expect(lookups).toBe(1);
    expect((await get(port, `http://rebind.test:${server.port}/`, auth)).status).toBe(403);
    expect(lookups).toBe(2);
  });

  it('checks every redirect', async () => {
    const server = await site((_message, response) => {
      response.writeHead(302, { Location: `http://inside.test:${server.port}/` }).end();
    });
    const { port, auth } = await filter(allowOnly(server.port));
    const first = await get(port, `http://media.test:${server.port}/`, auth);
    expect(first.status).toBe(302);
    expect((await get(port, String(first.headers.location), auth)).status).toBe(403);
  });

  it('refuses mail and other non-web ports', async () => {
    const { port, auth, instance } = await filter({ resolve: async () => ['93.184.215.14'] });
    for (const blocked of [22, 25, 445]) expect((await tunnel(port, `mail.test:${blocked}`, auth)).status).toBe(403);
    expect(instance.refusalFor('job')).toBe('port');
  });

  it('cuts running downloads and refuses new ones when it stops', async () => {
    const server = await site((_message, response) => {
      response.writeHead(200, { 'Content-Length': '1000000' });
      response.write('start');
    });
    const { port, auth, instance } = await filter(allowOnly(server.port));
    const running = get(port, `http://media.test:${server.port}/`, auth).then(() => 'finished', () => 'cut');
    await new Promise((done) => setTimeout(done, 200));
    instance.stop();
    expect(await running).toBe('cut');
    await expect(get(port, `http://media.test:${server.port}/`, auth)).rejects.toThrow();
  });
});

describe('system proxy', () => {
  it('asks the proxy for the checked address, not the name', async () => {
    const asked: string[] = [];
    const upstream = await tcpServer((socket) => {
      socket.on('data', (data) => {
        const text = String(data);
        if (text.startsWith('CONNECT')) {
          asked.push(text.split(' ')[1]!);
          socket.write('HTTP/1.1 200 OK\r\n\r\n');
        } else {
          socket.end('HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\nvia');
        }
      });
    });
    cleanups.push(upstream.close);
    const { port, auth } = await filter({
      resolve: async () => ['93.184.215.14'],
      findUpstream: async () => ({ host: '127.0.0.1', port: upstream.port }),
    });
    expect((await get(port, 'http://public.test/', auth)).body).toBe('via');
    expect(asked).toEqual(['93.184.215.14:80']);
  });

  it('stops instead of going around a proxy it cannot use', async () => {
    const server = await site((_request, response) => response.end('direct'));
    const refusing = await tcpServer((socket) => socket.once('data', () => socket.end('HTTP/1.1 407 No\r\n\r\n')));
    cleanups.push(refusing.close);
    const upstreams = [
      async () => 'unsupported' as const,
      async () => ({ host: '127.0.0.1', port: refusing.port }),
      async () => {
        throw new Error('no answer');
      },
    ];
    for (const findUpstream of upstreams) {
      const { port, auth, instance } = await filter({ ...allowOnly(server.port), findUpstream });
      expect((await get(port, `http://media.test:${server.port}/`, auth)).status).toBe(403);
      expect(instance.refusalFor('job')).toBe('system-proxy');
    }
    expect(server.connections()).toBe(0);
  });
});

describe('requests Pull makes itself', () => {
  const reason = (action: Promise<unknown>) =>
    action.then(
      () => 'allowed',
      (error: { reason: string }) => error.reason,
    );

  it('follows safe redirects and blocks unsafe ones', async () => {
    const server = await site((message, response) => {
      const to = (location: string) => response.writeHead(302, { Location: location }).end();
      if (message.url === '/ok') return to('/final');
      if (message.url === '/inside') return to(`http://inside.test:${server.port}/`);
      if (message.url === '/file') return to('file:///C:/Windows/win.ini');
      if (message.url === '/loop') return to('/loop');
      return void response.end('done');
    });
    const dialer = new Dialer(allowOnly(server.port));
    const fetchPath = (path: string) => safeFetch(dialer, `http://media.test:${server.port}${path}`, { maxBytes: 100 });
    expect(String((await fetchPath('/ok')).body)).toBe('done');
    expect(await reason(fetchPath('/inside'))).toBe('private-address');
    expect(await reason(fetchPath('/file'))).toBe('bad-link');
    expect(await reason(fetchPath('/loop'))).toBe('redirects');
  });

  it('limits size and time', async () => {
    const server = await site((message, response) => {
      if (message.url === '/slow') return;
      if (message.url === '/declared') return void response.writeHead(200, { 'Content-Length': '999999' }).end();
      const timer = setInterval(() => response.write('x'.repeat(1000)), 1);
      response.on('close', () => clearInterval(timer));
    });
    const dialer = new Dialer(allowOnly(server.port));
    const fetchPath = (path: string) =>
      safeFetch(dialer, `http://media.test:${server.port}${path}`, { maxBytes: 5000, timeoutMs: 700 });
    expect(await reason(fetchPath('/endless'))).toBe('too-large');
    expect(await reason(fetchPath('/declared'))).toBe('too-large');
    expect(await reason(fetchPath('/slow'))).toBe('timeout');
  });

  it('rejects a server whose certificate cannot be verified', async () => {
    const server = await tcpServer((socket) => socket.once('data', () => socket.end('not tls')));
    cleanups.push(server.close);
    const attempt = safeFetch(new Dialer(allowOnly(server.port)), `https://media.test:${server.port}/`, { maxBytes: 10 });
    await expect(attempt).rejects.toBeInstanceOf(FetchFailure);
  });
});
