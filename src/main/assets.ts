import { readFile } from 'node:fs/promises';
import { extname, join, relative, isAbsolute, resolve } from 'node:path';
import type { Session } from 'electron';
import { APP_ORIGIN, APP_SCHEME } from '../shared/config';

const ROOT = join(__dirname, 'renderer');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

export const CONTENT_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join('; ');

const HEADERS = {
  'Content-Security-Policy': CONTENT_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

const refuse = (status: number): Response => new Response(null, { status, headers: HEADERS });

export function locateAsset(root: string, requestUrl: string): string | null {
  let path: string;
  try {
    const url = new URL(requestUrl);
    if (`${url.protocol}//${url.host}` !== APP_ORIGIN) return null;
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (/[\u0000-\u001f\\:]/.test(path)) return null;
  const file = resolve(root, `.${path}`);
  const inside = relative(root, file);
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null;
  return Object.hasOwn(TYPES, extname(file)) ? file : null;
}

export function serveAssets(session: Session): void {
  session.protocol.handle(APP_SCHEME, async (request) => {
    if (request.method !== 'GET') return refuse(405);
    const file = locateAsset(ROOT, request.url);
    if (!file) return refuse(404);
    try {
      const body = await readFile(file);
      return new Response(new Uint8Array(body), {
        headers: { ...HEADERS, 'Content-Type': TYPES[extname(file)]! },
      });
    } catch {
      return refuse(404);
    }
  });
}
