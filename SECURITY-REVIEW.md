# Security review of version 1

Reviewed on 29 December 2026 against section 6 of `pull-master-prompt.md`. Every row names the code that does the work and the evidence. "Release check" is `npm run check:release`, which tests the packaged app. Test files are in `tests/`.

A row says "Pass, by reading" when no automated test proves it. Those rows are weaker evidence.

## Electron

| Rule | Code | Evidence | Result |
|---|---|---|---|
| Isolation, sandbox and web security on, Node off, in every build | `src/main/window.ts` | `ui/security`: keeps the page isolated. Release check: packaged settings | Pass |
| Only local packaged files, through a custom protocol | `src/main/assets.ts` | `unit/assets`, `ui/security`: blocks network requests | Pass |
| Strict content policy, no remote or inline scripts, no `eval` | `src/main/assets.ts` | `ui/security`: blocks scripts, eval and injected markup | Pass |
| No navigation, new windows or webviews. Every permission refused | `src/main/lockdown.ts` | `ui/security`: navigation and permission tests | Pass |
| `shell.openExternal` only for trusted hosts | Not used anywhere | Search of `src` finds no use. Stricter than the rule | Pass |
| A weakened start is refused | `src/main/lockdown.ts` | `unit/lockdown`. Release check: remote debugging and no sandbox are refused | Pass |
| Fuses | `electron-builder.config.mjs` | Release check reads 7 fuses from the packaged program, then attacks it: changed code, outside code, run-as-Node | Pass |
| No developer tools or debug pages | `src/main/window.ts`, `scripts/build.mjs` | `ui/security`: developer tools do not open. Release check: animation page left out, inspection port closed | Pass |

## Messages

| Rule | Code | Evidence | Result |
|---|---|---|---|
| Small typed bridge, no `ipcRenderer`, paths or general commands | `src/preload/index.ts` | `ui/security`: the bridge holds exactly 25 named functions and is frozen | Pass |
| Sender check | `src/main/ipc.ts` | `ui/security`: ignores a window it did not open | Pass |
| Strict schema, length limits, unknown fields rejected | `src/main/schema.ts`, `src/main/settings.ts` | `unit/schema`, `unit/control`, `ui/security`: 26 malformed messages rejected | Pass |
| Downloads are referred to by ID | `src/main/ipc.ts`, `src/main/downloads.ts` | `ui/security`: paths in place of IDs are rejected. The save folder is chosen in a Windows dialog | Pass |

## Playing it safe with video files

| Rule | Code | Evidence | Result |
|---|---|---|---|
| FFmpeg reads only local files of real media types | `src/main/video/join.ts` | `unit/join`, `integration/hostile-media`: 6 attacks | Pass since 1.0.1. Failed in 1.0.0 |

## Links and network

| Rule | Code | Evidence | Result |
|---|---|---|---|
| Only `http` and `https`. No user names, control characters or long links | `src/shared/link.ts` | `unit/link`, `ui/security`: checked again in the main process | Pass |
| This PC and local networks blocked, for every redirect | `src/main/net/address.ts`, `dialer.ts` | `unit/address`, `integration/filter`. `integration/ordinary`: a file that moves to a private address after the check | Pass |
| Provider servers only after a question, for one download | `dialer.ts`, `downloads.ts`, `services.ts` | `integration/provider`: nothing contacted after a no, answers not shared between downloads, PC and home network blocked after a yes. `ui/control` | Pass |
| Certificates always verified | `src/main/net/fetch.ts`, used by the file downloader too | `integration/filter`: rejects an unverifiable server | Pass. For yt-dlp by reading: no option to ignore certificates is passed |
| Question before every plain `http` link | `src/main/downloads.ts` | `ui/control`, `integration/provider` | Pass |
| Size, time and redirect limits | `src/main/net/fetch.ts` | `integration/filter`: limits size and time | Pass |
| Thumbnails loaded and checked in the main process | `src/main/video/thumbnail.ts` | `unit/video`, `ui/download`: thumbnail is local data | Pass |

## The network filter

| Rule | Code | Evidence | Result |
|---|---|---|---|
| `127.0.0.1`, random port, new password each launch, off command lines and logs | `src/main/net/filter.ts` | `integration/filter`, `integration/ordinary`: command line of the running tool. `check:real` reads real command lines | Pass |
| Resolve once, check, connect to that exact IP. IPv4, IPv6 and mapped IPv6 | `src/main/net/dialer.ts` | `integration/filter`: changing names, however addresses are written | Pass |
| HTTPS is not decrypted. No certificate installed | `src/main/net/filter.ts` | `integration/filter`: passes tunnels through untouched | Pass |
| Fail closed | `filter.ts`, `ordinary/files.ts` | `integration/filter`, `integration/video`: filter stopped during a download | Pass |
| yt-dlp, FFmpeg and Deno cannot go around it | `src/main/tools/environment.ts` | `integration/bypass`: every tool, over `http` and `https` | Pass, with the limit below: the tools obey a setting, not a firewall |
| Windows system proxy never bypassed silently | `src/main/net/dialer.ts`, `upstream.ts` | `integration/filter`: system proxy. `check:real`: the proxy is asked for an IP | Pass with a test proxy. Not tried with a real company proxy |

## Running the tools

| Rule | Code | Evidence | Result |
|---|---|---|---|
| Full path, argument list, no shell, links through input | `src/main/tools/process.ts`, `video/yt-dlp.ts` | `unit/video`: link off the command line, one link is one line, hostile format names refused | Pass |
| Minimal environment | `src/main/tools/environment.ts` | `unit/video` | Pass |
| yt-dlp ignores settings, plugins, commands and browser cookies | `src/main/video/yt-dlp.ts` | `unit/video` checks the options | Pass |
| Limits on output, time and number of processes | `process.ts`, `downloads.ts` | `integration/control`: never more downloads than allowed. Output and silence limits by reading | Pass |
| No administrator rights | `electron-builder.config.mjs` | `npm run check:installer` | Pass |

## Pull's own file downloader

| Rule | Code | Evidence | Result |
|---|---|---|---|
| Uses the same address checks, limit and fail-closed filter | `src/main/ordinary/files.ts` | `integration/ordinary`, `integration/speed` | Pass |
| A lying server or damaged record cannot produce a wrong file | `files.ts`, `ranges.ts` | `integration/ordinary`: false ranges, false sizes, changed files, damaged record | Pass |

## Chrome button

| Rule | Code | Evidence | Result |
|---|---|---|---|
| Only `nativeMessaging`, `contextMenus` and `activeTab` | `browser/extension/manifest.json` | `integration/browser`, `check:release`. `check:real` asks the installed Chrome, which reports no site access | Pass |
| Only the fixed extension ID | `browser/Link.cs`, `scripts/build-browser.mjs` | `integration/browser`: 5 false callers refused. `check:real`: Chrome refuses a copy with another ID | Pass |
| One message type, strict schema, small size | `Link.cs`, `src/main/browser.ts` | `integration/browser`: 7 malformed and 13 hostile messages refused | Pass |
| No web server. Private pipe with password | `src/main/browser.ts` | `integration/browser`: 7 attacks on the pipe, silent callers, floods | Pass |
| Link stays off the command line when Pull is started | `Link.cs` | `integration/browser` | Pass |
| Never starts a download, off by default | `App.tsx`, `services.ts` | `ui/control` | Pass |
| Registered for this user only, removed when uninstalled | `src/main/browser.ts`, `build/installer.nsh` | `check:installer` | Pass |

## Files

| Rule | Code | Evidence | Result |
|---|---|---|---|
| Names cleaned: separators, control characters, streams, reserved names, direction characters | `src/main/files/names.ts`, `server-name.ts` | `unit/names`, `unit/kinds`, `integration/ordinary`: `..\..\Startup\run.bat` becomes `run.bat` in the normal folder | Pass |
| Final path stays inside the folder, links and junctions handled | `src/main/files/deliver.ts` | `integration/files`: refuses a save folder that leads elsewhere | Pass |
| Hidden temporary folder on the same drive, then move | `src/main/files/workspace.ts` | `integration/files`, `integration/ordinary`: only the finished folder remains | Pass |
| Cleaning deletes only what Pull can prove it made | `src/main/files/workspace.ts` | `integration/files`: 7 tests, including links and forged records | Pass |
| Warning for synced folders | `src/main/files/synced.ts` | `unit/video`: recognises sync services | Pass |
| Never overwrites | `src/main/files/deliver.ts` | `integration/files`, `integration/control`: `a (2).bin` | Pass |
| Mark of the Web | `src/main/files/deliver.ts` | `integration/files`, `integration/ordinary` | Pass |
| Never opened automatically. Programs only "Show in folder", with a warning. Mismatched types warned about | `src/main/files/kinds.ts` | `unit/kinds`, `integration/ordinary`, `ui/control` | Pass |

## Tools and updates

| Rule | Code | Evidence | Result |
|---|---|---|---|
| Official release pages over HTTPS | `tools.json`, `src/main/tools/updates.ts` | `integration/updates`: only GitHub addresses are allowed | Pass |
| Pinned checksums, signed yt-dlp updates, old version kept on failure | `toolbox.ts`, `signature.ts`, `updates.ts` | `integration/updates`: official signature accepted, 7 bad updates refused | Pass. A live update has not happened yet, because no newer version was available to test with |
| Checksum again before each start | `src/main/tools/toolbox.ts` | `integration/files`, `integration/updates`: a tool changed later is refused | Pass |
| One-step replacement and rollback | `src/main/tools/updates.ts` | `integration/updates`: installs, survives a restart and goes back | Pass |
| The app does not update itself | None | No such code | Pass |

## Privacy

| Rule | Code | Evidence | Result |
|---|---|---|---|
| No analytics, tracking or crash uploads | None | No such code or package. The interface cannot reach the network at all | Pass, by reading |
| Private data removed from error details | `src/main/problem.ts` | `unit/control`: removes links, tokens and names. Pull writes no log files | Pass |
| Stored links encrypted, and a notice if that is impossible | `src/main/store.ts`, `services.ts` | `integration/control`: nothing readable in the file, nothing saved without encryption | Pass |
| "Clear history" and "Save history" | `src/main/downloads.ts` | `integration/control`, `ui/control` | Pass |
| Clipboard off by default, only links, nothing stored | `src/main/clipboard.ts` | `ui/control`: zero reads while off, other text and marked passwords ignored | Pass |

## Dependencies

| Rule | Code | Evidence | Result |
|---|---|---|---|
| Exact versions, lockfile, install scripts blocked | `.npmrc`, `package-lock.json` | By reading | Pass, by reading |
| `npm audit` | | 0 high, 0 critical, 7 moderate. Explained in `SECURITY.md` | Pass |
| No secrets in code, repository or installer | | Search of the repository. The only key is yt-dlp's public key | Pass, by reading |

## Installer

`npm run check:installer` installs into a temporary folder, opens the app and uninstalls it. All 17 checks passed on 29 December 2026:

- The installer never asks for administrator rights, and is listed for one Windows account only.
- The 38 installed files are identical to the release that passed the release check. Only the uninstaller is added.
- The app opens, closes when asked, and can be installed again over itself.
- Uninstalling removes the app, its entry, its shortcuts and its Chrome connection. An update keeps that connection.
- It takes 249 MB on disk, down from 693 MB, because Windows stores the files compressed.
- The installer is not signed, so SmartScreen may warn. This was not triggered here, because the file was made on this PC and carries no download mark.

## What the review found and fixed

| Found | Fixed by |
|---|---|
| aria2, used until 1.0.1, used the empty default proxy instead of the filter. It failed closed: no download worked and nothing went around the filter | Setting the filter for every connection type |
| A file tool that started while the old one was closing could be lost and keep running until Pull closed | Each start now tracks only its own process. `integration/control` counts processes afterwards |
| Two downloads starting at once could remove each other's temporary folder | Temporary folder work happens one step at a time |
| A saved record could name a file of another type than the one that was checked | The type must match the saved path |
| With a speed limit, one file with 8 connections took almost all the speed | Downloads take turns |
| **Serious, in 1.0.0.** A website could send a playlist disguised as a video. FFmpeg then opened any Windows path the website chose, including one on another computer, which could send your Windows login hash there, outside the filter. 4 of 6 attack variants worked | Fixed in 1.0.1. yt-dlp can no longer use FFmpeg. Pull runs FFmpeg itself, with local files and real media types only (`src/main/video/join.ts`). `integration/hostile-media` repeats all 6 attacks, `unit/join` checks the limits |
| yt-dlp could hand a stream link to FFmpeg, which supports connection types the filter does not cover | Same fix. Such streams are refused with a message |
| Shortcut files such as `.lnk`, `.url` and `.scf` can act when their folder is opened | Refused before downloading. `integration/ordinary` |
| A leftover picture stayed on screen after a failure | Separate keys, and a test that counts pictures |
