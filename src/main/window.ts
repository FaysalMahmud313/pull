import { join } from 'node:path';
import { BrowserWindow, Menu, nativeTheme, screen, type Session } from 'electron';
import { BUILD_KIND } from '../shared/build-kind';
import { APP_NAME, APP_ORIGIN } from '../shared/config';
import { trustSender } from './ipc';

const TITLES = {
  dev: `${APP_NAME} (development build)`,
  test: `${APP_NAME} (test build)`,
  release: APP_NAME,
};

export function openWindow(session: Session, page: 'index.html' | 'animation/index.html'): BrowserWindow {
  const area = screen.getPrimaryDisplay().workAreaSize;
  const width = page === 'index.html' ? 760 : 1060;
  const window = new BrowserWindow({
    title: TITLES[BUILD_KIND],
    width: Math.min(width, area.width),
    height: Math.min(860, area.height),
    minWidth: 420,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1F1F1F' : '#FFFFFF',
    webPreferences: {
      session,
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: false,
      devTools: BUILD_KIND === 'dev',
    },
  });

  trustSender(window.webContents);
  window.on('page-title-updated', (event) => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  window.webContents.on('context-menu', (_event, { isEditable, editFlags }) => {
    if (!isEditable) return;
    Menu.buildFromTemplate([
      { role: 'cut', enabled: editFlags.canCut },
      { role: 'copy', enabled: editFlags.canCopy },
      { role: 'paste', enabled: editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', enabled: editFlags.canSelectAll },
    ]).popup({ window });
  });
  void window.loadURL(`${APP_ORIGIN}/${page}`);
  return window;
}
