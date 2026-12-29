import { join } from 'node:path';

export function toolEnvironment(proxy: string, temp: string): NodeJS.ProcessEnv {
  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  return {
    SystemRoot: windows,
    PATH: join(windows, 'System32'),
    TEMP: temp,
    TMP: temp,
    HTTP_PROXY: proxy,
    HTTPS_PROXY: proxy,
    FTP_PROXY: proxy,
    ALL_PROXY: proxy,
    DENO_DIR: join(temp, 'deno'),
    DENO_NO_UPDATE_CHECK: '1',
    DENO_NO_PROMPT: '1',
    NO_COLOR: '1',
    YTDLP_NO_PLUGINS: '1',
  };
}
