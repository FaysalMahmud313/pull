import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export async function toolProcesses(folder: string): Promise<number> {
  const query = `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'yt-dlp.exe','ffmpeg.exe','deno.exe' -and $_.CommandLine -like '*${folder.split(/[\\/]/).slice(-2).join('\\')}*' }).Count`;
  const { stdout } = await promisify(execFile)('powershell', ['-NoProfile', '-Command', query]);
  return Number(stdout.trim());
}
