# Pull

A download manager for Windows: videos and ordinary files, with a simple interface. The full specification is `pull-master-prompt.md`. Risks and protections are in `SECURITY.md`. If a feature conflicts with a security rule, security wins and the user is told.

## Commands

| Command | What it does |
|---|---|
| `npm ci` | Install the exact locked packages. Install scripts are blocked. |
| `npx install-electron --no` | Fetch the Electron program after `npm ci`. |
| `npm run dev` | Build and open the app for development. |
| `npm run animation` | Open the development-only animation page. |
| `npm run typecheck` | Check types. |
| `npm run test:unit` | Unit tests. |
| `npm run fetch:tools` | Download the pinned tools into `vendor/tools` and verify them. |
| `npm run test:integration` | Filter, file and download tests with the real tools and a local server. |
| `npm run check:real` | Manual check with real Creative Commons films. Uses the internet. |
| `npm run test:ui` | Interface and security tests on the marked test build. |
| `npm run check:release` | Package the real release and check its fuses and settings. |
| `npm run installer` | Make the installer in the main folder, only from a release that passed `check:release`. Update its name in `README.md` when the version changes. |
| `npm run check:installer` | Install, open and uninstall in a temporary folder. |
| `npm test` | Types, unit, integration, interface and release checks. |

## Architecture

- `app.config.json`: the app name and IDs. This is the only place to rename the app.
- `src/main`: Electron main process. It owns all state and does all checking.
- `src/preload`: the small typed bridge, one function per action.
- `src/renderer`: React interface. It sends commands and shows events, nothing else.
- `src/main/net`: address check, `Dialer` (the only place that opens connections) and `NetworkFilter` (the local proxy).
- `src/main/files`: safe names, temporary job folders and moving finished files.
- `src/main/tools`: checksum check, minimal environment and process control.
- `src/main/video`: `YtDlpEngine`, qualities, progress and error messages.
- `src/main/ordinary`: `FileEngine`, Pull's own downloader for ordinary files.
- `src/main/browser.ts`: the private pipe that receives links from Chrome.
- `browser`: the Chrome extension and `Link.cs`, the small helper Chrome starts. `scripts/build-browser.mjs` builds both with the C# compiler that is part of Windows.
- `src/main/downloads.ts`: owns all download state and the queue.
- `src/main/services.ts`: connects the parts, settings, notifications and notices.
- `src/main/store.ts`: encrypted history and settings in SQLite.
- `licences`: licence texts that ship with the app.
- `tools.json`: pinned tool versions and checksums.
- `src/shared`: types, message names and formatting used by both sides.
- `src/renderer/animation`: development-only page. It is never built into test or release builds.
- `scripts`: building, packaging and the release check.
- `tests/unit`, `tests/integration`, `tests/ui`: Vitest and Playwright. `tests/manual` needs the internet and is never part of `npm test`.

There are three builds: `dev`, `test` and `release`, in `out/<kind>`. Packaging refuses anything except `release`.

There is no development web server. Every build loads local files through `app://`, so the security rules are identical while developing.

## Working rules

- Build one milestone at a time, in the order in section 8 of the prompt. Then run the tests, open the app, say what to click, and stop for the user's OK.
- Commit each working step.
- Ask before installing anything system-wide, downloading the bundled tools, or adding a package.
- Do not use Visual Studio, C++ Build Tools, Rust, or packages compiled on this PC.
- Pin exact versions. Run `npm audit` at each milestone.
- Never weaken a security rule to make something work or pass. Stop and ask.
- Never show fake data or simulated progress. Sample values are allowed only on the animation page, labelled as samples.
- Write code without comments or docstrings. Put explanations here, in `SECURITY.md` or in the chat.
- Sentence case. Font weights 400 and 500 only. Small text uses `--text-2`, not `--muted`.

## Security decisions

**Interface and messages**
- `contextIsolation`, `sandbox` and `webSecurity` stay on, and `nodeIntegration` stays off, in every build.
- Every message handler checks the sender and a strict schema. Unknown fields are rejected.
- The interface refers to downloads by ID and never sends file paths.

**Network filter**
- All yt-dlp, FFmpeg, Deno and file download traffic goes through a proxy inside Pull on `127.0.0.1`, with a random port and a new password on every launch. The password stays off command lines and out of logs.
- Resolve once, check, then connect to that exact IP. Cover IPv4, IPv6 and IPv4-mapped IPv6.
- Provider networks (`10/8`, `100.64/10`, `172.16/12`) open only after the user agrees, for one download. This PC, its own networks, `192.168/16` and link-local addresses never open. The main process asks with a Windows dialog, never the page. The same dialog asks before every `http` link.
- HTTPS passes through undecrypted. No certificate is ever installed.
- Fail closed: no proxy, no download, no direct connection.
- A VPN needs nothing special. With a Windows system proxy, send it the checked IP. If that is not possible, stop with a clear message. Never bypass it silently.

**Speed limit**
- The network filter paces both tools. Measured within 4% of the setting for each tool alone and together (`tests/integration/speed.test.ts`), and it changes live. Downloads take turns.

**FFmpeg**
- ffprobe is not shipped. yt-dlp must never run FFmpeg: it hands unsupported streams to FFmpeg. It gets a folder that does not exist, and downloads separate files.
- Only `src/main/video/join.ts` runs it, always with `-protocol_whitelist file` and `-format_whitelist`. The protocol limit alone is not enough: a disguised DASH or HLS playlist can open network paths such as `\\server\share`.

**File downloader**
- Runs inside Pull. Every connection goes through `NetworkFilter.connect()`. Its record of finished parts holds no links or passwords.

**Chrome button**
- Off by default. Never a web server: Chrome starts the helper, and the helper uses a named pipe with a new random name and password each time.
- The extension keeps its fixed ID and only `nativeMessaging`, `contextMenus` and `activeTab`. It never starts a download.
- `HKCU` is written only by the packaged release, and only after the user turns the switch on.

**yt-dlp updates**
- Only GitHub addresses, a valid signature from the key in `yt-dlp-key.json`, the right checksum and a newer version that really starts.

**Links**
- Reject line breaks and control characters first. Then pass links through a tool's input, never on its command line.

**Temporary files**
- Use a hidden folder on the destination drive. Delete only what Pull can prove it created, and never follow links or junctions while cleaning.
- Warn if the folder is synced by OneDrive or a similar service.

**Test build**
- It differs from the release only in what testing needs, shows "test build" in its title, and cannot be packaged.
- Fuses are always checked on the packaged release.
