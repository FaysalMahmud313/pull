# Pull

A download manager for Windows that saves videos and ordinary files, with a simple interface and strict security defaults.

**Version 1.2.0** · Windows 64-bit · No administrator rights needed

## Installation

### 1. Install Pull

1. Run **[Pull-Setup-1.2.0.exe](Pull-Setup-1.2.0.exe)** from this folder.
2. If Windows shows "Windows protected your PC", select **More info**, then **Run anyway**. The warning appears because the installer is not signed. Only continue if the file came from this folder.
3. Open Pull from the desktop or the Start menu.

Installing needs about 1 GB of free space. The installed app uses about 250 MB.

### 2. Add Pull to Chrome

The extension is loaded from Pull's own folder, so you add it by hand, once.

In Pull:

1. Open **Settings** (the gear icon).
2. Under **Chrome**, turn on **Chrome button**.
3. Select **Copy folder path**.

In Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode** and leave it on.
3. Select **Load unpacked**.
4. Paste the path into the **Folder** box, press Enter, then select **Select Folder**.
5. Open the puzzle icon next to the address bar and pin Pull.

### Update or uninstall

- **Update:** run the newer installer. Settings and the download list are kept.
- **Uninstall:** go to **Settings > Apps > Installed apps** in Windows. Remove the extension separately in `chrome://extensions`. Downloaded files and `%APPDATA%\Pull` are kept.

## Overview

![Pull downloading a file, with a finished download below it](docs/pull.png)

- **Videos:** 4K, 1080p, 720p or audio only as MP3, depending on what the site offers.
- **Files:** up to 8 connections per file, with pause and resume, even after a restart.
- **Queue:** up to 5 downloads at once, sorted into folders by type.
- **Speed limit:** one live limit across all downloads.
- **Chrome:** send a page, link or video to Pull from the toolbar or the right-click menu.
- **Privacy:** no analytics or crash reports. The download list is encrypted with your Windows account.

## Usage

1. Paste a link and select **Check link**.
2. Choose a quality, then select **Download**.

From Chrome, select the Pull button to send the current page, or right-click a link or video and select **Download with Pull**. Pull opens with the link filled in, and nothing downloads until you confirm.

Files are saved to `Downloads\Pull` by default.

### Private servers and links that are not secure

Pull asks before it uses either of these, every time you check a link:

- **A private server**, such as one run by your internet provider. Continue only if you know the server.
- **A link that starts with `http`.** It is not encrypted, so others on the network could see or change the download.

The answer applies to that download only. Pull never connects to your own PC or home network, and supports `http` and `https` links, not `ftp`.

### Limitations

- Playlists, subtitles and scheduled downloads are not supported.
- Pull does not remove copy protection, bypass paywalls or use browser cookies, so videos that need a login will not work.
- The extension does not take over Chrome's own downloads.

Only download content you have permission to save.

### Troubleshooting

| Problem | Solution |
|---|---|
| The Pull button in Chrome shows a red `!` | Hover over it to see the reason. Usually **Chrome button** is off in Pull's settings. |
| Chrome says the manifest is missing | The wrong folder was selected. Copy the folder path again and repeat **Load unpacked**. |
| Right-clicking a video shows the site's own menu | Use the Pull button in the toolbar instead. |
| A video site stopped working | In **Settings > Video tool**, select **Check now** to update yt-dlp. |

## Architecture

Pull is an Electron app written in TypeScript, with a React interface.

```text
Chrome extension ──> link helper (C#) ──> private pipe ──┐
                                                         v
React interface <── typed, validated messages ──> main process
                                                         │
                            ┌────────────────────────────┤
                            v                            v
                     yt-dlp and Deno              file downloader
                            └──────> network filter <────┘
                                           │
                                           v
                                       internet
```

- **Main process:** holds all state and checks every message. The interface is sandboxed and has no direct access to files or the network.
- **Network filter:** a local, password-protected proxy. It blocks private addresses and applies the speed limit. If it stops, downloads stop.
- **FFmpeg:** joins and converts finished downloads. It reads local files only.

| Path | Contents |
|---|---|
| `src/main` | Downloads, network, files, storage and tools |
| `src/preload` | The bridge between the interface and the main process |
| `src/renderer` | React interface |
| `src/shared` | Types and checks used by both sides |
| `browser` | Chrome extension and link helper |
| `scripts` | Build, packaging and release checks |
| `tests` | Unit, integration, interface and manual tests |

## Development

Requires 64-bit Windows, Node.js 24 or later, and .NET Framework 4, which is part of Windows. No C++ build tools are needed.

```powershell
npm ci
npx install-electron --no
npm run fetch:tools
npm run dev
```

In PowerShell, use `npm.cmd` and `npx.cmd` if script execution is blocked.

| Command | Purpose |
|---|---|
| `npm test` | Type check, all automated tests and the release check |
| `npm run check:real` | Manual checks that use the internet and the installed Chrome |
| `npm run check:release` | Build the release and check its security settings |
| `npm run installer` | Build the installer from a checked release |
| `npm run check:installer` | Install, open and uninstall in a temporary folder |

Build a release with the last three commands, in that order. Working rules and design decisions are in [CLAUDE.md](CLAUDE.md).

## Security

Every link, page, file name and server response is treated as hostile. [SECURITY.md](SECURITY.md) describes the protections and the limits that remain. [SECURITY-REVIEW.md](SECURITY-REVIEW.md) links each rule to its code and test.

## Licences

Pull includes yt-dlp, FFmpeg, Deno, Electron, React and Tabler Icons, each under its own licence. See [licences/README.txt](licences/README.txt). FFmpeg is covered by GPL 3, which sets conditions for sharing the installer with others.

No licence has been chosen for Pull's own code yet.
