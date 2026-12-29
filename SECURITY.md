# Security

Pull treats every link, web page, title, file name, thumbnail, server response and extension message as possibly hostile.

**Status: version 1.2.** Everything in the table below is built. `SECURITY-REVIEW.md` lists every rule with its code, its test and the result.

## Risks and protections

| Risk | Protection | Status |
|---|---|---|
| Injected code takes over the interface | Sandboxed, isolated page with no Node access. Strict content policy with no remote or inline scripts and no `eval`. | Built |
| The interface is pointed at a hostile page | Only packaged files load, through `app://`. Navigation, new windows, webviews, page downloads and all other page requests are blocked. | Built |
| A page asks for the camera, location or similar | Every permission request is refused. | Built |
| Forged or malformed messages reach the main process | Sender check, strict schema, length limits, unknown fields rejected. | Built |
| Another program starts Pull in a weakened mode | Fuses turn off run-as-Node, `NODE_OPTIONS` and inspection. The release refuses remote debugging and similar switches. | Built |
| The app's packaged code is altered | ASAR integrity check, and loading only from ASAR. | Built |
| A link hides an extra link or option | Line breaks, control characters, embedded user names and over-long links are rejected. Links go through a tool's input, never its command line. | Built |
| A link or redirect reaches this PC or the local network | Every tool is told to use Pull's network filter. It resolves once, checks, and connects to that exact IP, again for every redirect. If the filter stops, downloads stop. | Built |
| A link leads to a private server of your internet provider | Blocked until you agree in a Windows dialog that shows the name and address. The answer covers one download. Your PC and home network stay blocked even then. | Built |
| Another program uses the network filter | `127.0.0.1` only, random port, new password on every launch, separate user name for each job. | Built |
| A hostile title or file name escapes the folder | Name cleaning, a final path check, and never overwriting an existing file. Save folders that lead elsewhere through a link are refused. | Built |
| Cleaning up deletes someone else's files | A job folder is deleted only if a random secret inside it matches Pull's own record. Unknown files are kept and links are never followed. | Built |
| A downloaded file is dangerous | Mark of the Web on every file, nothing is opened automatically. Programs and scripts can only be shown in their folder, with a warning. A file whose content does not match its name gets a warning too. | Built |
| A tool or tool update has been tampered with | Pinned checksums, checked before every start. yt-dlp updates need a valid signature from the project's key, which is stored inside Pull. The last version is kept. | Built |
| A tool picks up settings, plugins or private data from this PC | Tools ignore configuration files and plugins, get no cookies, and start with a minimal environment that leaves out your user name and profile folders. | Built |
| A hostile thumbnail attacks the interface | Only JPEG, PNG and WebP within size limits, fetched through the same address check. | Built |
| Private links leak from history or logs | The list is encrypted with your Windows account. Links, tokens and names are removed from error details. Pull writes no log files. | Built |
| A website or another extension sends links to Pull | No web server. Chrome starts the helper only for Pull's extension ID, and the helper checks it again. One message type, a strict schema, a size limit, then all link checks. You still choose the quality, so nothing downloads by itself. | Built |
| Another program uses the Chrome connection | A private pipe with a random name and password, new each time, and at most two links a second. It exists only while "Chrome button" is on. | Built |
| A tool keeps running after a crash | Pull records each tool it starts. At the next start it ends only a process with the same number, program path and start time. | Built |

## The network filter and other network software

- **VPN:** works without setup, because the VPN carries Pull's connections like those of any other app. Some VPN tools answer name lookups with internal addresses. Pull would block those, and says so.
- **Windows system proxy:** Pull looks up and checks the address itself, then asks the system proxy to connect to that exact IP. If that is not possible, the download stops with a message. Pull never goes around the proxy silently.

## Bundled tools

| Tool | How the pinned file was checked |
|---|---|
| yt-dlp | Official checksum list, with a valid signature from the yt-dlp release key |
| Deno | Official checksum and the GitHub release digest |
| FFmpeg (gyan.dev build) | Official checksum and the GitHub release digest |

**Difference from the plan:** aria2 is gone since version 1.1, because it had known flaws and no fixed version. Pull downloads ordinary files itself. This code is new, so it has had less use than aria2.

## What Pull stores and sends

- `history.db` in Pull's settings folder holds the list, encrypted with your Windows account, and your settings, which are not encrypted. If Windows cannot encrypt, Pull tells you and saves no list.
- With "Save history" off, finished downloads are not stored. Unfinished ones are, so they can continue.
- `jobs.json` in Pull's settings folder holds the locations of temporary folders. It holds no links or titles.
- `browser-link.txt` exists only while "Chrome button" is on. It holds the name and password of the private pipe.
- "Chrome button" adds one registry entry for your Windows account, so Chrome can find the helper. Turning it off or uninstalling Pull removes it.
- `processes.json` holds the numbers and program paths of running tools.
- Uninstalling leaves the settings folder `%APPDATA%\Pull` and your downloads in place. Delete the settings folder yourself if you want it gone.
- Pull contacts the sites needed for the link you paste, and `github.com` once a day to look for a newer yt-dlp. You can turn that off in Settings. There is no analytics or crash upload.
- Those sites, and your internet provider or VPN, can see your IP address as they would in a browser.

## Dependencies

- Every package has an exact version and a committed lockfile. Package install scripts are blocked for all packages, with no exceptions.
- No npm package ships as a separate module. React and the icons are bundled into the interface, and everything else is used only for building and testing.
- `tar` is forced to 8.2.3 because `electron-builder` asks for a version with known high-severity problems.
- `npm audit` still reports 7 moderate problems, all from `minimatch` and `semver` inside `electron-builder`. They affect the packaging tool on the developer's PC, not the app. The suggested fix is an older major version of `electron-builder`, so it is not applied.

## Limits that remain

- **Programs already running under your Windows account.** They can read what you can read, including Pull's memory and settings, and can replace the whole app. The integrity check catches a changed `app.asar`, not a replaced `Pull.exe`.
- **The app is not signed.** Windows cannot confirm who made it, and SmartScreen will probably warn during installation.
- **Encrypted links are tied to your Windows account.** This protects against other accounts and stolen disks, not against programs you run.
- **HTTPS is not decrypted.** The network filter sees which server a tool contacts, not the page or file. It can block private addresses, not harmful content on a public server.
- **Version 1.0.0 had a serious hole. Do not use it.** A disguised playlist could make FFmpeg open a path on another computer. Fixed in 1.0.1, see `SECURITY-REVIEW.md`.
- **The Chrome button.** Any program under your account could read the pipe's password and offer Pull a link. It would appear in the window and Pull would look it up, but not download it. The extension folder is an ordinary folder, so such a program could also change the extension.
- **Deno is large, but stays.** A smaller JavaScript runtime would save about 100 MB, but would run code from video sites without Deno's sandbox.
- **Tools run with your permissions.** yt-dlp, FFmpeg and Deno handle hostile data, and a flaw in one could be used against you. Checksums prove a tool is the official one, not that it has no flaws. The network filter is a setting the tools obey, not a Windows firewall. Tests show that all three tools obey it, but an exploited tool could ignore it.
- **Checksums are read just before a tool starts.** A program already running under your account could swap the file in between.
- **A crash in the first 10 seconds of the very first start** can lose the list, because Windows has not saved the encryption key yet. Finished files are not affected.
- **Clipboard links.** While "Offer copied links" is on, Pull reads the text you copy once a second to look for links. It skips text that password managers mark as private, but some do not mark it.
- **"Open" trusts the file type, not the file.** A PDF or document from a stranger can still be harmful to the app that opens it.
- **If Pull crashes,** its filter stops, so running tools lose their connection. A merge that was already running may finish by itself. The leftovers are removed the next time Pull starts.
- **Unencrypted `http` links** can be read or changed by others on the network. Pull asks every time, but allows them if you agree.
- **A private server you allow** can send that one download on to other servers in the ranges `10.x`, `100.64.x` and `172.16.x` to `172.31.x`. On an office network, these can be company devices. Only agree if you know the server. Providers that use `192.168.x` stay blocked, because home devices use those addresses.
- **The proxy password** is passed to the tools in their environment, so it is visible to programs that can inspect Pull's processes under your account. It is not a defence against them.
- **Pull does not scan for viruses.** It leaves that to Windows.
- **Electron needs regular updates.** Version 45 is supported until April 2027. Pull does not update itself in version 1, so you must install newer versions.
