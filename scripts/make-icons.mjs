import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { app, BrowserWindow } from 'electron';

const root = join(dirname(import.meta.filename), '..');
const SIZES = [16, 24, 32, 48, 64, 128, 256];
const svg = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" style="display:block">
<rect x="1" y="1" width="22" height="22" rx="5.5" fill="#185FA5"/>
<g fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
<path d="M6.5 15.5v1.2a1.8 1.8 0 0 0 1.8 1.8h7.4a1.8 1.8 0 0 0 1.8-1.8v-1.2"/><path d="M8.3 10.6l3.7 3.7l3.7-3.7"/><path d="M12 5.4v8.7"/></g></svg>`;

app.commandLine.appendSwitch('force-device-scale-factor', '1');
async function draw() {
  const images = [];
  for (const size of SIZES) {
    const window = new BrowserWindow({ width: 256, height: 256, show: false, frame: false, transparent: true, webPreferences: { offscreen: true, sandbox: true } });
    await window.loadURL(`data:text/html,${encodeURIComponent(`<body style="margin:0;background:transparent">${svg(size)}`)}`);
    await new Promise((done) => setTimeout(done, 300));
    const image = await window.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
    images.push({ size, png: image.toPNG() });
    window.destroy();
  }
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, index) => {
    const at = 6 + index * 16;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  await mkdir(join(root, 'build'), { recursive: true });
  await writeFile(join(root, 'build', 'icon.ico'), Buffer.concat([header, ...images.map(({ png }) => png)]));
  for (const size of [16, 32, 48, 128]) {
    await writeFile(join(root, 'browser', 'extension', 'icons', `${size}.png`), images.find((image) => image.size === size).png);
  }
  await writeFile(join(root, 'src', 'main', 'tray.png'), images.find(({ size }) => size === 32).png);
  await writeFile(join(root, 'build', 'icon.png'), images.at(-1).png);
  app.quit();
}

app.on('window-all-closed', () => undefined);
void app.whenReady().then(draw);
