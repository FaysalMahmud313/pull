import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanUp } from './clean-up';
import { fileSite, sampleBytes } from './file-site';
import { closeAll, openPull } from './kit';
import { webServer, type TestServer } from './servers';

const MB = 1_000_000;
const TOLERANCE = 0.1;
const measured: string[] = [];
let base = '';
let server: TestServer;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'pull-speed-'));
  const data = sampleBytes(220 * MB);
  const site = fileSite({
    '/big.bin': { data },
    '/big.mp4': { data, type: 'video/mp4' },
    '/watch': { data: Buffer.from('<html><title>Big</title><video src="/big.mp4"></video></html>'), type: 'text/html', ranges: false },
  });
  server = await webServer(site.handler);
}, 30_000);
afterAll(async () => {
  await closeAll();
  await server?.close();
  await cleanUp(base);
  console.log(measured.join('\n'));
}, 30_000);

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function setup(name: string, links: readonly string[], limit: number) {
  const pull = await openPull(base, name, () => server.port);
  pull.filter.throttle.setLimit(limit * MB);
  const ids: string[] = [];
  for (const link of links) ids.push((await pull.begin(link, link === '/watch' ? 'best' : 'file')).download);
  for (const id of ids) await pull.until('downloading', { id });
  const total = () => pull.downloads.list().reduce((sum, { doneBytes }) => sum + doneBytes, 0);
  const measure = async (label: string, seconds: number) => {
    await pause(1500);
    const samples: number[] = [];
    let [bytes, time] = [total(), performance.now()];
    const [firstBytes, firstTime] = [bytes, time];
    for (let k = 0; k < seconds; k++) {
      await pause(1000);
      const [nextBytes, nextTime] = [total(), performance.now()];
      samples.push((nextBytes - bytes) / MB / ((nextTime - time) / 1000));
      [bytes, time] = [nextBytes, nextTime];
    }
    const mean = (bytes - firstBytes) / MB / ((time - firstTime) / 1000);
    measured.push(`${label}: ${mean.toFixed(2)} MB/s, each second ${samples.map((sample) => sample.toFixed(1)).join(' ')}`);
    return mean;
  };
  return { pull, ids, measure };
}

describe.concurrent('speed limit', () => {
  for (const [name, links] of [
    ['file tool', ['/big.bin']],
    ['video tool', ['/watch']],
    ['both together', ['/big.bin', '/watch']],
  ] as const) {
    for (const limit of [1, 8]) {
      it(`${name} at ${limit} MB/s`, async ({ expect }) => {
        const { pull, measure } = await setup(`${name}-${limit}`.replaceAll(' ', '-'), links, limit);
        const mean = await measure(`${name}, limit ${limit}`, 7);
        await pull.close();
        expect(Math.abs(mean - limit) / limit).toBeLessThan(TOLERANCE);
      }, 60_000);
    }
  }

  it('changes while downloading, and shares fairly', async ({ expect }) => {
    const { pull, ids, measure } = await setup('live', ['/big.bin', '/watch'], 2);
    expect(Math.abs((await measure('live, first 2', 5)) - 2)).toBeLessThan(0.3);
    pull.filter.throttle.setLimit(6 * MB);
    expect(Math.abs((await measure('live, then 6', 5)) - 6)).toBeLessThan(0.6);
    const before = ids.map((id) => pull.view(id)!.doneBytes);
    await pause(3000);
    const shares = ids.map((id, k) => pull.view(id)!.doneBytes - before[k]!);
    measured.push(`live, shares ${shares.map((share) => (share / MB).toFixed(1)).join(' and ')} MB`);
    expect(Math.min(...shares) / Math.max(...shares)).toBeGreaterThan(0.5);
    const left = ids.reduce((sum, id) => sum + 220 * MB - pull.view(id)!.doneBytes, 0);
    const started = performance.now();
    pull.filter.throttle.setLimit(null);
    for (const id of ids) await pull.until('done', { id, ms: 20_000 });
    const rate = left / MB / ((performance.now() - started) / 1000);
    measured.push(`live, no limit: ${rate.toFixed(0)} MB/s until both finished`);
    expect(rate).toBeGreaterThan(12);
    await pull.close();
  }, 60_000);
});
