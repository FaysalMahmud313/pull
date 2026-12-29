# Build "Pull": a clean, friendly download manager for Windows

You are building a real, working desktop app, not a mockup. It downloads videos and ordinary files, like IDM, but with a simple modern interface. The design is already approved, so follow section 4 closely.

**Security is a top priority.** Section 6 is mandatory. If a feature conflicts with it, security wins, and you tell me about the conflict.

"Pull" is a working name. Keep it in one config constant so it is easy to change.

## 1. How to work

1. Check my machine first: OS, Node.js LTS, npm and Git. Tell me what is missing and ask before installing anything system-wide. Do not install or use Visual Studio, C++ Build Tools or Rust. This plan assumes Windows 10 or 11. If I am on something else, stop and tell me what changes.
2. Look up the current documentation for Electron (including its security checklist and fuses), electron-builder, yt-dlp and Chrome native messaging before using their APIs or flags. Do not rely on memory.
3. Show me a short plan, then build the milestones in section 8 in order.
4. At the end of each milestone: run the tests, launch the app, tell me exactly what to click to check it, then stop and wait for my OK.
5. Use git, with a commit for each working step.
6. Create a `CLAUDE.md` with the commands, architecture and rules from this prompt.
7. Never weaken a security rule to make something work or to make a test pass. Stop and ask me.
8. Never leave fake data or simulated progress in the app. If something does not work, say so plainly.

## 2. Tech stack

| Part | Tool |
|---|---|
| App shell | Electron, a currently supported stable version |
| Backend | Electron main process, TypeScript in strict mode |
| Interface | React, TypeScript, Vite, plain CSS variables |
| Video links | yt-dlp (official standalone Windows executable) |
| JavaScript runtime for yt-dlp | Deno |
| Merging and conversion | FFmpeg |
| Ordinary files | Pull's own downloader, inside the app (replaced aria2 in version 1.1) |
| History and settings | SQLite, without anything compiled on my PC |
| Tests | Vitest, and Playwright for the Electron interface |
| Installer | electron-builder |
| Browser button | Chrome extension, Manifest V3, native messaging |

For SQLite, use Node's built-in module if the Electron version supports it, or a package with a ready-made Windows binary. Never add an npm package that must be compiled on my PC.

Keep dependencies few. Ask me before adding any package that is not listed here, and say why it is needed.

## 3. Features

### Version 1
- Paste a link and press Enter or Download.
- Detect whether it is a supported video page or a direct file.
- For videos, show the title, duration, thumbnail and only the qualities that really exist, with sizes. Label estimated sizes "about".
- Quality choices: 4K, 1080p, 720p, Audio only (MP3).
- Pause, resume, cancel, retry, remove. Removing an item from the list never deletes a finished file unless I choose that separately.
- Queue with up to 3 downloads at once, adjustable in settings.
- Pause all and Resume all.
- Speed limit.
- Filters: All, In progress, Finished.
- Automatic retry with increasing delays when the connection drops.
- Unfinished downloads survive closing the app or restarting the PC.
- Open file, and Show in folder.
- Save into Videos, Music, Documents, Archives and Other subfolders of a folder I choose. This can be turned off.
- Clipboard detection that offers to download a copied link. Off by default. It never starts a download by itself.
- System tray icon and a Windows notification when a download finishes.
- Light and dark mode that follow Windows.

### Version 2 (only after I approve version 1)
- Chrome extension.
- Playlists, with a checkbox for each video.
- Subtitles, including Bangla and English when available.
- Scheduled night downloads.

### Out of scope
- No DRM removal, no paywall bypass, and no collecting of browser cookies or passwords. If a video is protected or needs a login, show a clear message.
- Show a short first-run note: only download content you have permission to save.

## 4. Approved design

Cool, clean and calm. Flat surfaces, thin borders, generous spacing. No gradients, glow or heavy shadows. Sentence case everywhere. Two font weights: 400 and 500. Use Segoe UI Variable with a system fallback. Icons: Tabler outline.

If there is a `design.png` in this folder, it is a screenshot of the approved design. Match it. It wins over the hex values below.

### Layout, top to bottom, in one window
1. **Header:** download icon, app name, total speed on the right in MB/s.
2. **Link field:** full width, placeholder "Paste a video or file link". Errors appear directly underneath.
3. **Quality row:** 4K, 1080p, 720p, Audio only. The selected one is tinted blue. On the right, one dark primary button that includes the size, such as "Download, 420 MB".
4. **Main animation panel:** the cloud and folder scene below, then the file name, a line such as "8.2 MB/s, 24 s left", and a Pause, Resume or Download again button.
5. **Filters:** All, In progress, Finished. Pause all on the right.
6. **Download list:** file type icon, name, status line, pause and remove buttons, and a slim progress bar made of 8 parts.
7. **Speed limit slider** at the bottom. The far right means "No limit".

Clicking a name in the list shows it in the main panel. When the shown download finishes, keep it visible for about 3.5 seconds, then move to the next active one.

Default window 760 x 860, minimum 420 x 600. The list scrolls and the rest stays in place.

### Colours

| Token | Light | Dark |
|---|---|---|
| `--surface` | `#FFFFFF` | `#1F1F1F` |
| `--panel` | `#F4F4F2` | `#2A2A2A` |
| `--border` | `#DEDEDA` | `#3D3D3D` |
| `--text` | `#191919` | `#EFEFEF` |
| `--text-2` | `#5E5E5E` | `#B3B3B3` |
| `--muted` | `#878787` | `#878787` |
| `--accent` | `#378ADD` | `#378ADD` |
| `--accent-line` | `#185FA5` | `#85B7EB` |
| `--accent-bg` | `#D3E6F9` | `#0C447C` |
| `--success` | `#639922` | `#639922` |
| `--success-line` | `#3B6D11` | `#97C459` |
| `--success-bg` | `#DDECC8` | `#27500A` |
| `--danger` | `#A32D2D` | `#F09595` |

### Main animation
Small blue squares leave a cloud on the left, arc upward and drop into the open top of a folder on the right. The front pocket of the folder fills like liquid as the download progresses. The amount downloaded is in the middle of the folder, large, with the total below it: `231` over `of 420 MB`.

- **Downloading:** more and faster squares at higher speed. The liquid level is the real progress.
- **Unknown total size:** show only the downloaded amount and keep the liquid at a low, gently moving level. Never invent a percentage.
- **Paused:** everything freezes and turns grey.
- **Reconnecting:** frozen, with the status "Reconnecting".
- **Merging or converting:** full folder, no squares, status "Finishing up".
- **Finished:** the folder turns green and a round green tick pops in at the bottom right corner. Text stays dark in light mode and light in dark mode.
- **1000 MB or more:** use GB with two decimals, such as `0.56` over `of 1.40 GB`.
- **Reduced motion on in Windows:** show a still picture that only updates the level and numbers.
- Stop the animation loop when the window is hidden or minimised.

This is the approved geometry and motion. Port it to a React component called `CloudToFolder`. Keep the shapes, paths and timing. Update the SVG through refs inside `requestAnimationFrame`, not through React state on every frame.

```html
<svg viewBox="0 0 420 206" aria-hidden="true">
  <defs><clipPath id="fc"><rect x="244" y="86" width="150" height="98" rx="10"/></clipPath></defs>
  <path id="back" d="M254 54h44l14 16h72a10 10 0 0 1 10 10v94a10 10 0 0 1-10 10h-130a10 10 0 0 1-10-10v-110a10 10 0 0 1 10-10z" stroke-width="3" stroke-linejoin="round"/>
  <g id="packets"></g>
  <g id="front">
    <g clip-path="url(#fc)">
      <rect x="244" y="86" width="150" height="98" fill="var(--surface)"/>
      <path id="wave2" opacity=".55"/>
      <path id="wave1"/>
    </g>
    <rect id="outline" x="244" y="86" width="150" height="98" rx="10" fill="none" stroke-width="3"/>
    <text id="amount" x="319" y="137" text-anchor="middle" font-size="32" font-weight="500" fill="var(--text)"/>
    <text id="totalSize" x="319" y="160" text-anchor="middle" font-size="15" fill="var(--text)"/>
  </g>
  <g id="cloud">
    <path d="M42 158h70a29 29 0 0 0 5-57.5a40 40 0 0 0-76-9a33.5 33.5 0 0 0 1 66.5z" fill="var(--surface)" stroke="var(--accent-line)" stroke-width="3" stroke-linejoin="round"/>
    <path id="arrow" d="M78 110v28m-11-11l11 11l11-11" fill="none" stroke="var(--accent-line)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
  <g id="tick">
    <circle r="17" fill="var(--success)"/>
    <path d="M-7 0l5 5.5l9.5-10.5" fill="none" stroke="#FFFFFF" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>
```

```js
// p = progress 0..1, rate = MB/s, dt = seconds since last frame
// state = 'active' | 'paused' | 'done'
// 26 packets, created once:
const packets = Array.from({ length: 26 }, (_, k) => ({
  lane: k % 5 - 2,
  offset: (k * 0.618) % 1,
  size: 6 + (k * 7 % 5) * 1.3,
  speed: 0.8 + (k * 3 % 7) * 0.07,
}));

// The clock only advances while downloading. Cap rate at 20 here
// so very fast connections stay smooth to look at.
if (state === 'active') phase += dt * (0.4 + Math.min(rate, 20) * 0.07);

// Liquid
const wave = (y, amp, shift) => {
  let d = 'M240 190';
  for (let x = 240; x <= 398; x += 4)
    d += `L${x} ${(y + Math.sin(x / 17 + shift) * amp).toFixed(1)}`;
  return d + 'L398 190Z';
};
const level = 184 - p * 102;
const amp = state === 'done' || p === 0 ? 0 : 3.5;
wave1.d = wave(level, amp, phase * 3.2);
wave2.d = wave(level - (amp ? 5 : 0), amp, -phase * 2.4 + 2);

// Packets: rounded squares (rx 2.5) on a cubic curve from cloud to folder
const visible = state === 'active' ? 8 + Math.min(18, rate * 1.6)
              : state === 'paused' ? 8 : 0;
packets.forEach((b, k) => {
  const u = (phase * 0.42 * b.speed + b.offset) % 1, v = 1 - u, L = b.lane;
  const x = v*v*v*112 + 3*v*v*u*172 + 3*v*u*u*(312 + L*5) + u*u*u*(322 + L*15);
  const y = v*v*v*112 + 3*v*v*u*(48 + L*13) + 3*v*u*u*(-2 + L*7) + u*u*u*108;
  // centre a square of b.size on (x, y)
  // opacity = k < visible ? Math.min(1, u * 7) : 0
  // colour: --accent when active, --muted when paused
});

// Small movements
cloud.translateY = Math.sin(phase * 1.5) * 3;
arrow.translateY = state === 'active' ? Math.sin(phase * 5) * 3 : 0;
folderScale = 1 + (state === 'active' ? Math.max(0, Math.sin(phase * 5)) * 0.012 : 0);
// scale #back and #front around (319, 184)

// Tick at (390, 182): t runs 0..1 over 350 ms after finishing
tickScale = t * (1 + 0.5 * Math.sin(t * Math.PI));

// Colours         outline           liquid            folder back
// active          --accent-line     --accent-bg       --accent-bg
// paused          --muted           --border          --surface
// done            --success-line    --success-bg      --success-bg
```

### The 8-part progress bar
- **Ordinary files:** fill each part from the bytes really saved in that eighth of the file.
- **yt-dlp downloads:** there is no such information, so fill the 8 parts from left to right using total progress. Do not fake parallel parts.
- Blue while active, grey when paused, green when finished.

### Accessibility
Everything works with the keyboard, focus is visible, icon buttons have labels, and finish and error messages are announced to screen readers. Do not announce constantly changing numbers.

## 5. Backend rules

### Architecture
- One TypeScript `DownloadEngine` interface with two implementations: `YtDlpEngine` and `Aria2Engine`.
- A single queue manager in the main process owns all state. The interface only sends commands and displays events.
- States: `queued`, `probing`, `downloading`, `paused`, `reconnecting`, `processing`, `done`, `failed`. Reject invalid transitions.
- Send progress to the interface at most 5 times a second per download. The animation smooths between updates.
- Save state changes immediately and progress every few seconds.

### yt-dlp
- Probe with JSON output. Download with one JSON progress line at a time, using `--newline` and `--progress-template`. Never parse the human-readable output.
- Ignore any user config file, and pass the FFmpeg and Deno locations explicitly.
- High-quality videos usually arrive as separate video and audio streams, and progress restarts for each one. Combine both into one total so the MB count never jumps backwards.
- Get the final file path from yt-dlp itself. Do not guess it.
- Send links through the program's input (`--batch-file -`), never on the command line, where other programs can read them. Section 6 has the checks that come first.
- Pause means ending the whole process tree and keeping the partial files. Resume means continuing from them. End the full process tree on pause, cancel and exit. At startup, clean up leftover processes, but only ones you can prove this app started (check the process ID, start time and executable path).
- Handle Bangla and other Unicode titles, characters Windows does not allow, reserved names and very long paths.

### File downloader
- It runs inside Pull, so it needs no extra program, port or password. Every connection goes through the network filter.
- Use up to 8 connections per file. Fall back to one when the server does not support ranges.
- Record which parts are saved, without links or passwords, so downloads resume after a restart.
- Never trust what a server says about ranges and sizes.

### Speed limit
The limit covers both engines together.

**First choice:** apply it in the network filter from section 6, so it changes live for both tools. Use this only if a test shows it is accurate and stable with yt-dlp and the file downloader, alone and together. Show me the measurements.

### Bundled tools
- Download official builds, verify their checksums, and pin versions in one file. Ask me before downloading them.
- Keep yt-dlp in the app data folder so it can be updated. Video sites change often, so check for updates once a day and add a "Check now" button. The app does the update itself, following the rules in section 6. If an update fails, keep the old version working.
- Include the licence notices for FFmpeg, yt-dlp and Deno. Tell me what their licences require if I share this app publicly.

### Error messages
Say what happened and what to do next, in plain words. Cover: no internet, unsupported site, private or removed video, login required, protected video, disk full, folder not writable, link expired, and yt-dlp out of date. Keep technical details behind a "Show details" button with Copy.

## 6. Security (mandatory)

### What to defend against
Assume that any link, web page, video title, file name, thumbnail, server response and extension message may be hostile. The app must stay safe if:
- a website sends a malicious title, file name, redirect or file
- the interface is compromised by injected code
- another website or program on this PC tries to control the app
- a download tool or update has been tampered with

Write this threat model in `SECURITY.md`, with the protection used for each risk and an honest list of what remains.

### Electron
- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`. Never turn these off, including in development.
- Load only local, packaged interface files, through a custom app protocol instead of `file://`. Never load a remote page in any window.
- Strict content security policy: no remote scripts, no inline scripts and no `eval` in release builds.
- Block all navigation, new windows and webviews. Deny every browser permission request by default.
- `shell.openExternal` accepts only `https` links from a short fixed list of trusted hosts.
- Refuse to start a release build when it is launched with switches that weaken it, such as remote debugging or a disabled sandbox. The fuses do not cover these.
- Set the Electron fuses for release builds: disable run-as-Node, `NODE_OPTIONS` and command-line inspection. Enable ASAR integrity and loading only from ASAR.
- No developer tools, debug pages or remote debugging in release builds.

### Messages between the interface and the main process
- Expose a small typed preload API with one function per action. Never expose `ipcRenderer`, file paths to act on, or a general "run command" function.
- In the main process, check the sender of every message and validate every value against a strict schema with length limits. Reject unknown fields.
- The interface refers to downloads by ID. The main process looks up the real path and link.

### Links and network
- Accept only `http` and `https`. Reject links that contain a user name or password, control characters or excessive length.
- By default, block links to this PC and to private or local network addresses. Decision for version 1.2: servers on an internet provider's private network are allowed for one download after I agree to a warning. This PC and the home network stay blocked. Ask before every link that is not secure. Check the resolved address and every redirect in requests the app makes itself. yt-dlp follows redirects itself, so its traffic goes through the network filter below. Document any gap that remains.
- Always verify HTTPS certificates. Never add an option to ignore certificate errors.
- Warn before downloading a file over plain `http`.
- Limit the size, time and number of redirects for metadata and thumbnail requests.
- Load thumbnails in the main process, check that they are really images, limit their size, and pass them to the interface as local data.

### The network filter
All traffic from yt-dlp, FFmpeg, Deno and the file downloader goes through a small proxy inside Pull.
- Listen on `127.0.0.1` only, with a random port and a new random password on every launch. Keep the password off the command line and out of logs.
- Resolve each address once, check it, then connect to that exact IP, so DNS cannot change between the check and the connection. Cover IPv4, IPv6 and IPv4-mapped IPv6 addresses.
- Pass HTTPS through without decrypting it. Never install a certificate.
- Fail closed: if the proxy stops, downloads stop. No direct connections.
- Prove with tests that yt-dlp, FFmpeg and Deno traffic cannot go around it.
- A VPN needs nothing special, because it carries Pull's connections like those of any other app.
- If Windows uses a system proxy, never bypass it silently. Resolve and check the address in Pull, then ask the system proxy to connect to that exact IP. If that is not possible (for example a proxy type Pull does not support, or a network where only the proxy can look up names), stop with a clear message.

### Running the tools
- Start tools by full path with an argument list and `shell: false`. Never build a command string. Pass links through the program's input, not as arguments. Reject line breaks and control characters first, so one link can never become two links or an extra option.
- Pass a minimal environment to child processes.
- yt-dlp: ignore user configuration, do not load plugins, do not run external commands, and do not read browser cookies.
- Limit output size, running time and the number of processes, so a hostile page cannot freeze the PC.
- The app must run without administrator rights and never ask for them.

### Files
- Clean every file name: remove path separators, control characters, trailing dots and spaces, alternate data stream names, reserved Windows names and text-direction characters that hide the real extension.
- After building the final path, resolve it and confirm it is still inside the chosen folder. Handle symbolic links and junctions.
- Download into a hidden temporary folder on the destination drive, then move the file when it is complete.
- Clean up abandoned temporary files safely. Delete only what Pull can prove it created, by matching its own records and a marker. Never follow links or junctions while cleaning.
- Warn me if the chosen folder is synced by OneDrive or a similar service.
- Never overwrite an existing file without asking.
- Add the Windows "Mark of the Web" to finished files, so SmartScreen and Office protections still work.
- Never open or run a downloaded file automatically. For programs and scripts (`exe`, `msi`, `bat`, `cmd`, `ps1`, `vbs`, `js`, `scr`, `lnk`, `jar` and similar), offer only "Show in folder", with a clear warning. Also warn when a file's real type does not match its extension.

### Tools and updates
- Download tools only from their official release pages over HTTPS.
- Verify a pinned SHA-256 checksum before first use. For yt-dlp updates, verify the project's signed checksum file with its public key stored inside the app. If verification fails, delete the download and keep the old version.
- Check the stored checksum again before starting each tool.
- Install updates by replacing the file in one step, and keep the last working version for rollback.
- The app itself does not update automatically in version 1.

### Privacy
- No analytics, tracking or crash uploads.
- Links can contain private tokens. Remove query strings, tokens and user names from logs and error details.
- Encrypt stored links with Electron `safeStorage`. If it is unavailable, tell me instead of silently saving plain text.
- Add "Clear history" and a "Do not save history" setting.
- Clipboard detection stays off by default, reads only while enabled, looks only for links, and never stores or logs other clipboard content.

### Dependencies
- Pin exact versions, commit the lockfile and install with `npm ci`.
- Block package install scripts by default and allow only the ones that are needed, listed with a reason.
- Run `npm audit` at each milestone. Fix high and critical problems, or explain why one does not apply.
- Never put secrets, keys or tokens in the code, the repository or the installer.

## 7. Chrome extension (built in version 1.1)

Decision: the helper is a small C# program, built with the compiler that is part of Windows. It passes the link through a private named pipe.

- A toolbar button that sends the current page, and a right-click item "Download with Pull" for links, videos and pages.
- Request only the permissions needed: `nativeMessaging`, `contextMenus`, `activeTab`. No access to all sites and no reading of browsing history.
- A small native messaging host passes the link to the running app, or starts the app first. Register it for the current user only, so no administrator rights are needed. Before building it, show me the options that need no C++ compiler and keep the Electron fuses in section 6 switched on.
- Never open a local web server for the extension, because any website could try to reach it.
- Treat every message as untrusted: allow one message type, a strict schema and a small size limit, then apply all link checks from section 6.
- Use a fixed extension ID and allow only that ID in the host manifest.
- The app shows the quality choices. The extension never starts a download by itself.
- I will load it through Chrome's developer mode. Do not plan for the Chrome Web Store.

## 8. Milestones

1. **Skeleton:** the Electron window with all Electron and message rules from section 6 in place from the first commit, the full design, light and dark mode, an empty state, and the `CloudToFolder` component. Add a development-only page with sliders for progress, speed and state so I can check the animation. Leave it out of release builds.
2. **First real video:** paste a link, probe, choose a quality, download and merge, with real numbers in the folder.
3. **Control:** pause, resume, cancel, retry, the queue, and recovery after restart.
4. **Ordinary files:** the file downloader with the real 8-part bar and the speed limit.
5. **Finish:** settings, folders, tray, notifications, clipboard detection, yt-dlp updates and error messages.
6. **Security review:** go through section 6 line by line and show me a table with each rule, the file that implements it, the test that proves it, and pass or fail. Then try to break the app yourself, fix what you find, and repeat. Do not mark a rule as passed without evidence.
7. **Installer:** a per-user Windows installer. Test a clean install and uninstall. Tell me about any SmartScreen warning caused by an unsigned app.
8. **Version 2:** the extension, then playlists, subtitles and scheduling, one at a time.

## 9. Testing

- Unit tests for state transitions, progress merging, file name cleaning, link validation and size formatting.
- Integration tests against a small local HTTP server that supports ranges, no ranges, slow speed, dropped connections and unknown size. Automated tests must not depend on real websites.
- Interface tests for paste, validation, quality choice and the paused, failed and finished states.
- Security tests with hostile input: command injection in links and titles, `../` and absolute paths, reserved names, hidden extensions, HTML and scripts in titles, redirects to `127.0.0.1` and private addresses, oversized responses, invalid messages from the interface, and tools with a wrong checksum. Each must be blocked.
- Network filter tests: names that resolve to private addresses, names that change between lookups, IPv4-mapped IPv6 addresses, redirects from public to private addresses, a wrong password, and the filter stopping during a download.
- A separate test build for interface tests. It may differ from the release only in what testing needs. Mark it clearly, and make packaging it as an installer impossible.
- An automated check on the packaged app that the Electron settings and fuses are really on. Check the fuses on the real release build, never on the test build.
- For manual checks, use Creative Commons or public domain videos, such as the Blender open movies.

### Version 1 is done when
- A 1080p video downloads, merges and plays with sound.
- Audio only produces a working MP3.
- Pausing, closing the app, reopening it and resuming continues from the same point.
- Turning Wi-Fi off and on recovers without my help.
- Three downloads run together without the interface stuttering.
- After closing the app, no yt-dlp, FFmpeg or Deno process is left running.
- The numbers in the folder match the real file, and never go backwards during normal downloading.
- Every rule in section 6 has passed with evidence, and `npm audit` shows no unexplained high or critical problems.
- All tests pass and the installer works without administrator rights.

Start now with step 1 of section 1: check my machine, then show me your plan.
