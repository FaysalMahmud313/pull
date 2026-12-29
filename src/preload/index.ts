import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { CHANNELS, type PullApi } from '../shared/api';

const listen =
  <T>(channel: string) =>
  (listener: (value: T) => void) => {
    const forward = (_event: IpcRendererEvent, value: T) => listener(value);
    ipcRenderer.on(channel, forward);
    return () => void ipcRenderer.off(channel, forward);
  };

const api: PullApi = {
  submitLink: (link) => ipcRenderer.invoke(CHANNELS.submitLink, { link }),
  cancelCheck: () => ipcRenderer.invoke(CHANNELS.cancelCheck, {}),
  startDownload: (videoId, quality) => ipcRenderer.invoke(CHANNELS.startDownload, { videoId, quality }),
  pauseDownload: (id) => ipcRenderer.invoke(CHANNELS.pauseDownload, { id }),
  resumeDownload: (id) => ipcRenderer.invoke(CHANNELS.resumeDownload, { id }),
  downloadAgain: (id) => ipcRenderer.invoke(CHANNELS.downloadAgain, { id }),
  removeDownload: (id) => ipcRenderer.invoke(CHANNELS.removeDownload, { id }),
  recycleFile: (id) => ipcRenderer.invoke(CHANNELS.recycleFile, { id }),
  openFile: (id) => ipcRenderer.invoke(CHANNELS.openFile, { id }),
  showInFolder: (id) => ipcRenderer.invoke(CHANNELS.showInFolder, { id }),
  pauseAll: () => ipcRenderer.invoke(CHANNELS.pauseAll, {}),
  resumeAll: () => ipcRenderer.invoke(CHANNELS.resumeAll, {}),
  readDetails: (id) => ipcRenderer.invoke(CHANNELS.readDetails, { id }),
  copyDetails: (id) => ipcRenderer.invoke(CHANNELS.copyDetails, { id }),
  listDownloads: () => ipcRenderer.invoke(CHANNELS.listDownloads, {}),
  onDownloadsChanged: listen(CHANNELS.downloadsChanged),
  readStatus: () => ipcRenderer.invoke(CHANNELS.readStatus, {}),
  onStatusChanged: listen(CHANNELS.statusChanged),
  changeSetting: ({ name, value }) => ipcRenderer.invoke(CHANNELS.changeSetting, { name, value }),
  chooseFolder: () => ipcRenderer.invoke(CHANNELS.chooseFolder, {}),
  clearHistory: () => ipcRenderer.invoke(CHANNELS.clearHistory, {}),
  updateVideoTool: () => ipcRenderer.invoke(CHANNELS.updateVideoTool, {}),
  restoreVideoTool: () => ipcRenderer.invoke(CHANNELS.restoreVideoTool, {}),
  showLicences: () => ipcRenderer.invoke(CHANNELS.showLicences, {}),
  onLinkCopied: listen(CHANNELS.linkCopied),
  onLinkSent: listen(CHANNELS.linkSent),
  copyExtensionFolder: () => ipcRenderer.invoke(CHANNELS.copyExtensionFolder, {}),
};

contextBridge.exposeInMainWorld('pull', api);
