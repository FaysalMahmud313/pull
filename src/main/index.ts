import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, Menu, protocol, session, type BrowserWindow, type Tray } from 'electron';
import { BUILD_KIND } from '../shared/build-kind';
import { APP_ID, APP_NAME, APP_SCHEME, APP_SLUG } from '../shared/config';
import { serveAssets } from './assets';
import { registerHandlers } from './ipc';
import { lockContents, lockSession, hasWeakeningSwitch } from './lockdown';
import { Services } from './services';
import { killEverything } from './tools/process';
import { createTray } from './tray';
import { openWindow } from './window';

const QUIT_TIMEOUT = 10_000;

function start(): void {
  app.enableSandbox();
  app.setName(APP_NAME);
  app.setAppUserModelId(APP_ID);
  const showAnimation = BUILD_KIND === 'dev' && process.argv.includes('--animation');
  if (BUILD_KIND === 'dev') {
    const profile = `${APP_NAME} ${showAnimation ? 'animation' : 'development'}`;
    app.setPath('userData', join(app.getPath('appData'), profile));
  }
  if (BUILD_KIND === 'test') {
    app.setPath('userData', process.env.PULL_TEST_PROFILE ?? mkdtempSync(join(tmpdir(), `${APP_SLUG}-test-`)));
  }

  if (!app.requestSingleInstanceLock()) {
    app.exit(0);
    return;
  }

  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true } },
  ]);
  lockContents();
  if (BUILD_KIND !== 'dev') Menu.setApplicationMenu(null);

  let window: BrowserWindow | null = null;
  let tray: Tray | null = null;
  let services: Services | null = null;
  let quitting = false;

  const show = () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };

  app.on('second-instance', show);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (!services || quitting) return;
    event.preventDefault();
    quitting = true;
    window?.hide();
    const timeout = new Promise((done) => setTimeout(done, QUIT_TIMEOUT));
    void Promise.race([services.stop().catch(() => undefined), timeout]).finally(() => {
      killEverything();
      tray?.destroy();
      app.exit(0);
    });
  });

  void app.whenReady().then(async () => {
    const ui = session.fromPartition(`${APP_SLUG}-interface`);
    lockSession(session.defaultSession);
    lockSession(ui);
    serveAssets(ui);
    services = new Services(() => window);
    registerHandlers(services);
    await services.start();
    window = openWindow(ui, showAnimation ? 'animation/index.html' : 'index.html');
    window.on('close', (event) => {
      if (quitting || !services?.keepInTray) return;
      event.preventDefault();
      window?.hide();
    });
    window.on('closed', () => {
      window = null;
    });
    tray = createTray({
      open: show,
      pauseAll: () => services?.downloads.pauseAll(),
      resumeAll: () => services?.downloads.resumeAll(),
      quit: () => app.quit(),
    });
  });
}

if (BUILD_KIND === 'release' && hasWeakeningSwitch(process.argv.slice(1))) app.exit(1);
else start();
