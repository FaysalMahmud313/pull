import type { Refusal, RefusalReason } from './net/dialer';

interface Extra {
  temporary?: boolean;
  details?: string;
  server?: string | null;
}

export class Problem extends Error {
  readonly temporary: boolean;
  readonly details: string;
  readonly server: string | null;

  constructor(message: string, { temporary = false, details = '', server = null }: Extra = {}) {
    super(message);
    this.temporary = temporary;
    this.details = redact(details);
    this.server = server;
  }
}

export const FILTER_STOPPED = 'The network protection inside Pull stopped, so downloads stopped too. Close Pull and open it again.';

const REFUSALS: Record<RefusalReason, string> = {
  'private-address': 'This link leads to this PC or your local network, so Pull blocked it.',
  'provider-address': 'This file is on a private server that you have not allowed yet. Choose Try again to decide.',
  port: 'This link uses a connection type that Pull does not allow.',
  'not-found': 'Pull could not find this website. Check the link and your internet connection.',
  unreachable: 'The website did not answer. Check your internet connection and try again.',
  'system-proxy': 'Pull could not connect safely through your Windows proxy. Check the proxy settings and try again.',
};
const LASTING: ReadonlySet<RefusalReason> = new Set<RefusalReason>(['private-address', 'provider-address', 'port']);

const TEMPORARY = true;
const PATTERNS: readonly [RegExp, string, boolean?][] = [
  [/no space left|errno 28|not enough space/i, 'The disk is full. Free some space and try again.'],
  [/permission denied|errno 13/i, 'Pull cannot save to this folder. Check the folder and try again.'],
  [/\bDRM\b/i, 'This video is protected, so it cannot be saved.'],
  [/confirm you.?re not a bot/i, 'The website is asking for a check that Pull cannot do. Try again later.'],
  [/private video|video is private/i, 'This video is private.'],
  [/sign in|log ?in|logged.in|members.only|subscri|cookies|purchase|rent this/i, 'This video needs an account. Pull does not use your accounts.'],
  [/not available in your country|geo.?restrict/i, 'This video is not available in your country.'],
  [/has been removed|been terminated|no longer available|video unavailable|HTTP Error 4(?:04|10)/i, 'This video was removed or is not available.'],
  [/requested format is not available/i, 'This quality is no longer offered. Remove this download and check the link again.'],
  [/live event will begin|premieres in|is_live|does not pass filter/i, 'Live videos cannot be saved yet. Try again when it has ended.'],
  [/ffmpeg (?:could not be found|is not installed)|requires ffmpeg/i, 'This video uses a stream type that Pull cannot save safely.'],
  [/HTTP Error 429/i, 'The website asks you to slow down. Wait a while and try again.'],
  [/HTTP Error 403/i, 'The website refused this download. The link may have expired. Check it again.'],
  [/certificate/i, 'The website could not prove its identity, so Pull stopped.'],
  [/unsupported url|no video formats|no video could be found/i, 'Pull found no video at this link.'],
  [/timed out|timeout|connection|network|proxy|incomplete ?read|more expected|HTTP Error 5\d\d|remote end closed|getaddrinfo|EOF occurred/i, 'The connection dropped. Check your internet connection and try again.', TEMPORARY],
  [/unable to extract|please report this issue|confirm you are on the latest version|signature extraction|nsig/i, 'The video tool may be out of date. Open Settings, choose Check now, then try again.'],
];

export function redact(text: string): string {
  return text
    .replace(/\b([a-z][a-z0-9+.-]*):\/\/(?:[^\s/@'"]*@)?([^\s/?#'"<>()]*)[^\s'"<>()]*/gi, '$1://$2/...')
    .replace(/([a-z]:\\+users\\+)[^\\\s'"]+/gi, '$1...')
    .replace(/\b(?=[\w-]*\d)[\w-]{24,}\b/g, '...')
    .replace(/((?:token|key|sig|signature|password|secret|auth|session)\w*\s*[=:]\s*)[^\s&,;'"]+/gi, '$1...')
    .slice(-4000);
}

export const explainRefusal = (reason: RefusalReason): string => REFUSALS[reason];

export const refusalProblem = ({ reason, server }: Refusal): Problem =>
  new Problem(REFUSALS[reason], { temporary: !LASTING.has(reason), details: `Network filter: ${reason}`, server });

export function errorProblem(errors: string): Problem {
  const relevant = errors
    .split('\n')
    .filter((line) => line.includes('ERROR'))
    .join('\n');
  const match = PATTERNS.find(([pattern]) => pattern.test(relevant));
  return new Problem(match?.[1] ?? 'This download did not work. Try again, or try another link.', {
    temporary: match?.[2] ?? false,
    details: relevant || errors,
  });
}

export const explainErrors = (errors: string): string => errorProblem(errors).message;
