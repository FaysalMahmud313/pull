import type { Session } from 'electron';
import type { UpstreamProxy } from './dialer';

export function parseProxyAnswer(answer: string): UpstreamProxy {
  const first = answer.split(';')[0]?.trim() ?? '';
  if (first === 'DIRECT') return 'direct';
  const match = /^PROXY (\[[0-9a-f:]+\]|[a-z0-9_.-]+):(\d{1,5})$/i.exec(first);
  if (!match) return 'unsupported';
  return { host: match[1]!.replace(/^\[(.*)\]$/, '$1'), port: Number(match[2]) };
}

export const systemUpstream =
  (session: Session) =>
  async (host: string, port: number): Promise<UpstreamProxy> => {
    const scheme = port === 80 ? 'http' : 'https';
    return parseProxyAnswer(await session.resolveProxy(`${scheme}://${host}:${port}/`));
  };
