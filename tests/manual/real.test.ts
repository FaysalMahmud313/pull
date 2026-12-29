import { execFile } from 'node:child_process';
import { mkdtemp, readdir } from 'node:fs/promises';
import { connect, createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanUp } from '../integration/clean-up';
import type { QualityId } from '../../src/shared/api';
import { Dialer } from '../../src/main/net/dialer';
import { safeFetch } from '../../src/main/net/fetch';
import { checksumFrom, isSignedByYtDlp } from '../../src/main/tools/signature';
import { BUNDLED_YT_DLP } from '../../src/main/tools/toolbox';
import { githubSource } from '../../src/main/tools/updates';
import { openPull } from '../integration/kit';
import { inspectMedia } from '../integration/media';

const WATCH = `$tools = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'yt-dlp.exe','ffmpeg.exe','deno.exe' })
$tools | ForEach-Object { $name = $_.Name; Get-NetTCPConnection -OwningProcess $_.ProcessId -ErrorAction SilentlyContinue | ForEach-Object { "$name -> $($_.RemoteAddress)" } }
if ($tools | Where-Object { $_.CommandLine -match 'https?:|:[0-9a-f]{64}@' }) { 'LINK OR PASSWORD ON A COMMAND LINE' }`;

const FOLDERS = { video: 'Videos', audio: 'Music', document: 'Documents', archive: 'Archives', other: 'Other' };

let base = '';
beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'pull-real-'));
});
afterAll(() => cleanUp(base));

const watchTools = async (): Promise<string[]> =>
  (await promisify(execFile)('powershell', ['-NoProfile', '-Command', WATCH])).stdout.split(/\r?\n/).filter(Boolean);

async function save(name: string, link: string, quality: QualityId) {
  const pull = await openPull(base, name, () => 0, { dialer: {} });
  const { downloads, history, root } = pull;
  try {
    const result = await downloads.check(link);
    if (result.status !== 'ready') return result;
    downloads.start(result.video.id, quality);
    const seen = new Set<string>();
    let view = downloads.list()[0]!;
    while (view.state !== 'done' && view.state !== 'failed') {
      for (const line of await watchTools()) seen.add(line);
      view = downloads.list()[0]!;
    }
    const amounts = history.filter(({ state }) => state === 'downloading').map(({ doneBytes }) => doneBytes);
    const file = join(root, FOLDERS[view.kind], view.name);
    return {
      title: result.video.title,
      thumbnail: result.video.thumbnail !== null,
      qualities: result.video.qualities,
      state: view.state,
      error: view.error,
      plannedBytes: history.findLast(({ state }) => state === 'downloading')?.totalBytes,
      finalBytes: view.doneBytes,
      wentBackwards: amounts.some((amount, index) => index > 0 && amount < amounts[index - 1]!),
      connections: [...seen],
      media: view.state === 'done' && quality !== 'file' ? await inspectMedia(file) : null,
      folder: await readdir(root),
    };
  } finally {
    await pull.close();
  }
}

describe.concurrent('Creative Commons films', () => {
  it('YouTube, 1080p', async () => {
    console.log(await save('youtube', 'https://www.youtube.com/watch?v=SkVqJ1SGeL0', '1080p'));
  }, 110_000);

  it('Wikimedia Commons, audio', async () => {
    const page = 'https://commons.wikimedia.org/wiki/File:Caminandes_-_Gran_Dillama_-_Blender_Foundation%27s_new_Open_Movie.webm';
    console.log(await save('commons', page, 'audio'));
  }, 110_000);

  it('Wikimedia Commons, one ordinary file', async () => {
    const link = 'https://commons.wikimedia.org/wiki/Special:FilePath/Big_Buck_Bunny_-_forest.jpg';
    console.log(await save('file', link, 'file'));
  }, 110_000);

  it('yt-dlp release on GitHub', async () => {
    const source = githubSource(new Dialer());
    const version = await source.latest();
    const [sums, signature] = await Promise.all([
      source.file(version, 'SHA2-256SUMS', 100_000),
      source.file(version, 'SHA2-256SUMS.sig', 10_000),
    ]);
    console.log({ version, bundled: BUNDLED_YT_DLP, signed: isSignedByYtDlp(sums, signature), checksum: checksumFrom(sums, 'yt-dlp.exe') });
  }, 30_000);

  it('HTTPS through a system proxy', async () => {
    const asked: string[] = [];
    const proxy = createServer((client) => {
      client.once('data', (data) => {
        const [, host = '', port = ''] = /^CONNECT \[?([^\]\s]+?)\]?:(\d+) /.exec(String(data)) ?? [];
        asked.push(host);
        const remote = connect(Number(port), host, () => {
          client.write('HTTP/1.1 200 OK\r\n\r\n');
          remote.pipe(client).pipe(remote);
        });
        remote.on('error', () => client.destroy());
        client.on('error', () => remote.destroy());
      });
    });
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done));
    const { port } = proxy.address() as AddressInfo;
    const dialer = new Dialer({ findUpstream: async () => ({ host: '127.0.0.1', port }) });
    const { body } = await safeFetch(dialer, 'https://example.com/', { maxBytes: 100_000 });
    console.log({ bytes: body.length, asked });
    proxy.close();
  }, 30_000);
});
