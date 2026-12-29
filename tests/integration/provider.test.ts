import { mkdtemp, readFile } from 'node:fs/promises';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { isProviderAddress } from '../../src/main/net/address';
import { Dialer, Refusal } from '../../src/main/net/dialer';
import { cleanUp } from './clean-up';
import { fileSite, sampleBytes } from './file-site';
import { closeAll, openPull } from './kit';
import { webServer, type TestServer } from './servers';

const DATA = sampleBytes(3_000_000, 5);
let base = '';
let open: TestServer;
let provider: TestServer;
const seen: string[] = [];

const page = (body: string) => ({ data: Buffer.from(`<html><title>Film</title><body>${body}</body></html>`), type: 'text/html' });

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'pull-provider-'));
  const files = fileSite({ '/a.bin': { data: DATA }, '/home': { data: Buffer.alloc(1) }, '/slow.bin': { data: DATA, bytesPerSecond: 200_000 } });
  const outside = fileSite({ '/a.bin': { data: DATA }, '/page': page('') });
  open = await webServer((message, response) => {
    const to = (host: string, path: string) => response.writeHead(302, { Location: `http://${host}:${open.port}${path}` }).end();
    if (message.url === '/moved') return void to('isp.test', '/a.bin');
    return void outside.handler(message, response);
  });
  provider = await webServer(
    (message, response) => {
      seen.push(message.url ?? '');
      const to = (host: string) => response.writeHead(302, { Location: `http://${host}:${open.port}/a.bin` }).end();
      if (message.url === '/home') return void to('inside.test');
      if (message.url === '/pc') return void to('[::1]');
      return void files.handler(message, response);
    },
    '127.0.0.2',
    open.port,
  );
});

afterAll(async () => {
  await closeAll();
  await Promise.all([open.close(), provider.close()]);
  await cleanUp(base);
});

const setup = async (name: string) => {
  const pull = await openPull(base, name, () => open.port);
  return { ...pull, isp: (path: string) => `http://isp.test:${open.port}${path}` };
};
const BOTH = { insecure: 'isp.test', server: 'isp.test (127.0.0.2)' };

describe.concurrent('servers of an internet provider', () => {
  it('asks once, then downloads', async ({ expect }) => {
    const { downloads, risks, until, isp } = await setup('yes');
    const result = await downloads.check(isp('/a.bin'));
    if (result.status !== 'ready') throw new Error(JSON.stringify(result));
    downloads.start(result.video.id, 'file');
    const done = await until('done');
    expect(risks).toEqual([BOTH]);
    expect(done.doneBytes).toBe(DATA.length);
    expect(await downloads.show(done.id)).toEqual({ ok: true });
  });

  it('contacts nothing when the answer is no', async ({ expect }) => {
    const { downloads, answers, isp } = await setup('no');
    answers.push(false);
    expect(await downloads.check(isp('/never.bin'))).toEqual({ status: 'cancelled' });
    expect(downloads.list()).toEqual([]);
    expect(seen).not.toContain('/never.bin');
    await downloads.check(isp('/never.bin'));
    expect(seen).toContain('/never.bin');
  }, 40_000);

  it('asks again for every link and every repeated download', async ({ expect }) => {
    const { downloads, risks, answers, until, isp } = await setup('every');
    const result = await downloads.check(isp('/a.bin'));
    if (result.status !== 'ready') throw new Error(JSON.stringify(result));
    downloads.start(result.video.id, 'file');
    const { id } = await until('done');
    answers.push(false);
    await downloads.askAgain(id);
    expect(downloads.list()[0]!.state).toBe('done');
    await downloads.askAgain(id);
    await until('done');
    await downloads.check(isp('/a.bin'));
    expect(risks).toEqual([BOTH, BOTH, BOTH, BOTH]);
  });

  it('does not let one answer open another download', async ({ expect }) => {
    const { downloads, risks, answers, isp, link } = await setup('scope');
    expect((await downloads.check(isp('/a.bin'))).status).toBe('ready');
    answers.push(true, false);
    expect(await downloads.check(link('/moved'))).toEqual({ status: 'cancelled' });
    expect(risks.slice(1)).toEqual([
      { insecure: 'media.test', server: null },
      { insecure: null, server: 'isp.test (127.0.0.2)' },
    ]);
  });

  it('never reaches this PC or the home network, even when allowed', async ({ expect }) => {
    const { downloads, risks, isp } = await setup('home');
    for (const path of ['/home', '/pc']) {
      expect(await downloads.check(isp(path))).toMatchObject({ status: 'problem', message: expect.stringContaining('Pull blocked it') });
    }
    expect(risks).toEqual([BOTH, BOTH]);
    for (const link of ['http://127.0.0.1/', 'http://192.168.1.1/', 'http://169.254.169.254/', 'http://[::1]/', 'http://inside.test/']) {
      expect(await downloads.check(link), link).toMatchObject({ status: 'problem' });
    }
    expect(risks).toHaveLength(2);
  });

  it('remembers the answer for an unfinished download, and stores it encrypted', async ({ expect }) => {
    const first = await setup('restart');
    const result = await first.downloads.check(first.isp('/slow.bin'));
    if (result.status !== 'ready') throw new Error(JSON.stringify(result));
    first.downloads.start(result.video.id, 'file');
    await first.until('downloading');
    await first.close();
    expect((await readFile(join(first.profile, 'history.db'))).includes('isp.test')).toBe(false);
    const second = await setup('restart');
    expect((await second.until('done')).doneBytes).toBe(DATA.length);
    expect(second.risks).toEqual([]);
  }, 40_000);

  it('knows which addresses may be asked about', async ({ expect }) => {
    for (const address of ['172.16.18.10', '10.20.30.40', '100.64.0.9', '::ffff:172.16.18.10']) expect(isProviderAddress(address), address).toBe(true);
    const own = Object.values(networkInterfaces()).flatMap((entries) => entries ?? []);
    const never = ['127.0.0.1', '0.0.0.0', '192.168.1.1', '169.254.169.254', '224.0.0.1', '8.8.8.8', '172.32.0.1', '::1', 'fe80::1', 'fd00::1', '', 'x', ...own.map(({ address }) => address)];
    for (const address of never) expect(isProviderAddress(address), address).toBe(false);
    const dialer = new Dialer({ resolve: async (host) => (host === 'mixed.test' ? ['172.16.18.10', '127.0.0.1'] : ['172.16.18.10']) });
    const reason = (host: string, from = dialer) => from.open(host, 80).then(() => 'open', (error: unknown) => (error as Refusal).reason);
    expect(await reason('film.test')).toBe('provider-address');
    expect(await reason('mixed.test')).toBe('private-address');
    expect(await reason('mixed.test', dialer.withProvider())).toBe('private-address');
    expect(await reason('127.0.0.1', dialer.withProvider())).toBe('private-address');
    expect(await reason('192.168.1.1', dialer.withProvider())).toBe('private-address');
  });
});
