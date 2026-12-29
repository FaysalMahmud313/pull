import { serverName } from './files/server-name';
import type { Dialer } from './net/dialer';
import { FetchFailure, safeFetch } from './net/fetch';
import { Problem } from './problem';

export interface FoundFile {
  type: string;
  bytes: number | null;
  version: string | null;
  title: string;
  extension: string;
  attachment: boolean;
}

const PLAYLIST_TYPE = /mpegurl|dash\+xml/;
const PLAYLIST_NAME = new Set(['m3u8', 'm3u', 'mpd']);
const PAGE_TYPE = /^(?:$|text\/html$|application\/(?:xhtml\+xml|xml|json)$|text\/xml$)/;

export async function inspectLink(dialer: Dialer, link: string, signal: AbortSignal): Promise<FoundFile> {
  const { url, contentType, headers } = await safeFetch(dialer, link, {
    maxBytes: 0,
    headersOnly: true,
    timeoutMs: 15_000,
    signal,
  });
  const length = /^\d{1,15}$/.test(headers['content-length'] ?? '') ? Number(headers['content-length']) : null;
  const disposition = String(headers['content-disposition'] ?? '');
  const stamp = headers['last-modified'] ?? headers.etag;
  return {
    type: contentType,
    bytes: headers['content-encoding'] ? null : length,
    version: stamp ? `${length ?? ''}|${stamp}`.slice(0, 600) : null,
    attachment: /^\s*attachment/i.test(disposition),
    ...serverName(url, contentType, disposition),
  };
}

export const isPlaylist = ({ type, extension }: FoundFile): boolean => PLAYLIST_TYPE.test(type) || PLAYLIST_NAME.has(extension);
export const isPage = ({ type }: FoundFile): boolean => PAGE_TYPE.test(type);

export function fetchProblem({ reason, status }: FetchFailure): Problem {
  const details = `Request: ${reason}${status ? ` ${status}` : ''}`;
  if (reason === 'certificate') return new Problem('The website could not prove its identity, so Pull stopped.', { details });
  if (reason === 'bad-link' || reason === 'redirects') return new Problem('This link leads somewhere Pull does not allow.', { details });
  if (reason !== 'status' || status >= 500 || status === 408) {
    return new Problem('The connection dropped. Check your internet connection and try again.', { temporary: true, details });
  }
  if (status === 401) return new Problem('This file needs an account. Pull does not use your accounts.', { details });
  if (status === 404 || status === 410) return new Problem('This file no longer exists at this link.', { details });
  if (status === 429) return new Problem('The website asks you to slow down. Wait a while and try again.', { details });
  return new Problem('The website refused this download. The link may have expired. Copy it again from the website.', { details });
}
