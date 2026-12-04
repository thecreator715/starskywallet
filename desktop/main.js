// Starsky Wallet desktop app: opens the live wallet (always up to date, same origin as the web app) and falls back to the bundled copy when offline.
const { app, BrowserWindow, shell, Menu, ipcMain } = require('electron');
const { execFile } = require('child_process');
const path = require('path');
const LIVE = 'https://starsky-luma.org/';
function make() {
  const w = new BrowserWindow({ width: 1280, height: 860, minWidth: 420, minHeight: 600, backgroundColor: '#05070d', title: 'Starsky Wallet', webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.js') } });
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  w.webContents.on('did-fail-load', (_e, code, _d, url, main) => { if (main && url.startsWith(LIVE) && code !== -3) w.loadFile(path.join(__dirname, 'app', 'index.html')); });
  w.loadURL(LIVE);
}
// Only our own pages may ask, and the only thing this runs is `docker --version` with no input from the page.
ipcMain.handle('docker-check', (e) => new Promise(res => { const u = (e.senderFrame && e.senderFrame.url) || ''; if (!(u.startsWith(LIVE) || u.startsWith('file://'))) return res({ ok: false, error: 'not allowed' }); execFile('docker', ['--version'], { timeout: 8000 }, (err, out) => res(err ? { ok: false, error: 'Docker was not found. Install Docker Desktop first.' } : { ok: true, version: String(out).trim().slice(0, 80) })); }));
app.whenReady().then(() => { Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }])); make(); app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) make(); }); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
