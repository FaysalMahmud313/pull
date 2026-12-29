import { Menu, nativeImage, Tray } from 'electron';
import { APP_NAME } from '../shared/config';
import icon from './tray.png?inline';

export interface TrayActions {
  open(): void;
  pauseAll(): void;
  resumeAll(): void;
  quit(): void;
}

export function createTray({ open, pauseAll, resumeAll, quit }: TrayActions): Tray {
  const tray = new Tray(nativeImage.createFromDataURL(icon));
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Open ${APP_NAME}`, click: open },
      { type: 'separator' },
      { label: 'Pause all', click: pauseAll },
      { label: 'Resume all', click: resumeAll },
      { type: 'separator' },
      { label: 'Quit', click: quit },
    ]),
  );
  tray.on('click', open);
  return tray;
}
