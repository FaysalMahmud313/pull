import { app, type Session } from 'electron';
import { BUILD_KIND } from '../shared/build-kind';
import { APP_ORIGIN } from '../shared/config';

const WEAKENING_SWITCHES = new Set([
  'allow-file-access-from-files',
  'allow-running-insecure-content',
  'auto-open-devtools-for-tabs',
  'disable-features',
  'disable-site-isolation-trials',
  'disable-web-security',
  'enable-blink-features',
  'host-resolver-rules',
  'host-rules',
  'ignore-certificate-errors',
  'ignore-certificate-errors-spki-list',
  'js-flags',
  'load-extension',
  'no-sandbox',
  'proxy-pac-url',
  'proxy-server',
  'remote-allow-origins',
  'remote-debugging-address',
  'remote-debugging-pipe',
  'remote-debugging-port',
  'renderer-cmd-prefix',
  'single-process',
  'unsafely-treat-insecure-origin-as-secure',
  'utility-cmd-prefix',
]);

export const hasWeakeningSwitch = (args: readonly string[]): boolean =>
  args.some((arg) => {
    const name = /^(?:--?|\/)([^=]+)/.exec(arg.trim())?.[1];
    return name !== undefined && WEAKENING_SWITCHES.has(name.toLowerCase());
  });

export function lockSession(session: Session): void {
  session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
  session.on('will-download', (event) => event.preventDefault());
  session.webRequest.onBeforeRequest((details, respond) => {
    const allowed =
      details.url.startsWith(`${APP_ORIGIN}/`) ||
      (BUILD_KIND === 'dev' && details.url.startsWith('devtools://'));
    respond({ cancel: !allowed });
  });
}

export function lockContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('will-frame-navigate', (event) => event.preventDefault());
    contents.on('will-redirect', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
}
