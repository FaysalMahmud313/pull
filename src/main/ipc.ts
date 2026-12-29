import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { CHANNELS, QUALITY_IDS, type QualityId } from '../shared/api';
import { APP_ORIGIN, MAX_LINK_LENGTH } from '../shared/config';
import { exactObject, identifier, InvalidMessage, oneOf, text, type Check } from './schema';
import type { Services } from './services';
import { readChange } from './settings';

const trusted = new WeakSet<WebContents>();

export const trustSender = (contents: WebContents): void => {
  trusted.add(contents);
};

function isTrusted(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return (
    trusted.has(event.sender) &&
    frame !== null &&
    frame === event.sender.mainFrame &&
    frame.origin === APP_ORIGIN
  );
}

function handle<T, R>(channel: string, check: Check<T>, action: (message: T) => R): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    if (!isTrusted(event) || args.length !== 1) throw new InvalidMessage();
    return action(check(args[0]));
  });
}

const nothing = exactObject<Record<string, never>>({});
const byId = exactObject<{ id: string }>({ id: identifier });

export function registerHandlers(services: Services): void {
  const { downloads } = services;
  handle(CHANNELS.submitLink, exactObject<{ link: string }>({ link: text(MAX_LINK_LENGTH * 2) }), ({ link }) =>
    downloads.check(link),
  );
  handle(CHANNELS.cancelCheck, nothing, () => downloads.cancelCheck());
  handle(
    CHANNELS.startDownload,
    exactObject<{ videoId: string; quality: QualityId }>({ videoId: identifier, quality: oneOf(QUALITY_IDS) }),
    ({ videoId, quality }) => downloads.start(videoId, quality),
  );
  handle(CHANNELS.pauseDownload, byId, ({ id }) => downloads.pause(id));
  handle(CHANNELS.resumeDownload, byId, ({ id }) => downloads.retry(id));
  handle(CHANNELS.downloadAgain, byId, ({ id }) => downloads.askAgain(id));
  handle(CHANNELS.removeDownload, byId, ({ id }) => downloads.remove(id));
  handle(CHANNELS.recycleFile, byId, ({ id }) => downloads.recycle(id));
  handle(CHANNELS.openFile, byId, ({ id }) => downloads.open(id));
  handle(CHANNELS.showInFolder, byId, ({ id }) => downloads.show(id));
  handle(CHANNELS.pauseAll, nothing, () => downloads.pauseAll());
  handle(CHANNELS.resumeAll, nothing, () => downloads.resumeAll());
  handle(CHANNELS.readDetails, byId, ({ id }) => downloads.details(id));
  handle(CHANNELS.copyDetails, byId, ({ id }) => services.copyDetails(id));
  handle(CHANNELS.listDownloads, nothing, () => downloads.list());
  handle(CHANNELS.readStatus, nothing, () => services.firstStatus());
  handle(
    CHANNELS.changeSetting,
    (value) => readChange(exactObject<{ name: unknown; value: unknown }>({ name: (name) => name, value: (wanted) => wanted })(value)),
    (change) => services.changeSetting(change),
  );
  handle(CHANNELS.chooseFolder, nothing, () => services.chooseFolder());
  handle(CHANNELS.clearHistory, nothing, () => downloads.clearHistory());
  handle(CHANNELS.updateVideoTool, nothing, () => services.updateVideoTool());
  handle(CHANNELS.restoreVideoTool, nothing, () => services.restoreVideoTool());
  handle(CHANNELS.copyExtensionFolder, nothing, () => services.copyExtensionFolder());
  handle(CHANNELS.showLicences, nothing, () => services.showLicences());
}
