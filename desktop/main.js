// Starsky Wallet desktop app: opens the live wallet (always up to date, same origin as the web app) and falls back to the bundled copy when offline.
const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('path');
const LIVE = 'https://starsky-luma.org/';
function make() {
  const w = new BrowserWindow({ width: 1280, height: 860, minWidth: 420, minHeight: 600, backgroundColor: '#05070d', title: 'Starsky Wallet', webPreferences: { contextIsolation: true, sandbox: true } });
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  w.webContents.on('did-fail-load', (_e, code, _d, url, main) => { if (main && url.startsWith(LIVE) && code !== -3) w.loadFile(path.join(__dirname, 'app', 'index.html')); });
  w.loadURL(LIVE);
}
app.whenReady().then(() => { Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }])); make(); app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) make(); }); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
