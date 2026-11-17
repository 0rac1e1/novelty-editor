// Novelty Editor - Electron main process.
// Serves the app from a private app:// address (so WebAssembly and ES modules work safely) and
// handles Save / Open / Export file dialogs.
const { app, BrowserWindow, protocol, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { createUpdater } = require('./updater');

const ROOT = __dirname;
const ALLOWED = [
  'index.html',
  'style.css',
  'src',
  'assets',
  'node_modules/three',
  'node_modules/manifold-3d',
  'node_modules/opentype.js',
  'node_modules/fflate',
  'vendor',
  'package.json',
];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.map': 'application/json',
};

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1240,
    minHeight: 640,
    title: 'Novelty Editor',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#eef2f7',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadURL('app://novelty/index.html');
}

app.whenReady().then(() => {
  protocol.handle('app', async (request) => {
    try {
      let rel = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
      if (rel === '') rel = 'index.html';
      const full = path.resolve(ROOT, rel);
      const inside = ALLOWED.some((a) => {
        const base = path.resolve(ROOT, a);
        return full === base || full.startsWith(base + path.sep);
      });
      if (!inside) return new Response('Not allowed', { status: 403 });
      const data = await fs.promises.readFile(full);
      return new Response(data, {
        headers: { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' },
      });
    } catch (err) {
      return new Response('Not found', { status: 404 });
    }
  });

  ipcMain.handle('save-file', async (event, { defaultName, filters, data }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters });
    if (canceled || !filePath) return null;
    await fs.promises.writeFile(filePath, typeof data === 'string' ? data : Buffer.from(data));
    return filePath;
  });

  ipcMain.handle('open-file', async (event, { filters }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
    if (canceled || !filePaths[0]) return null;
    return { path: filePaths[0], data: await fs.promises.readFile(filePaths[0]) };
  });

  const updater = createUpdater({
    isPackaged: app.isPackaged,
    platform: process.platform,
    env: process.env,
    version: app.getVersion(),
    getAutoUpdater: () => require('electron-updater').autoUpdater,
    send: (state) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('updates:status', state)),
    openExternal: (url) => shell.openExternal(url),
    readUpdateConfig: () => {
      try { return fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8'); } catch (e) { return null; }
    },
  });
  ipcMain.handle('updates:configure', (e, opts) => updater.configure(opts));
  ipcMain.handle('updates:state', () => updater.getState());
  ipcMain.handle('updates:check', () => updater.check());
  ipcMain.handle('updates:download', async () => { await updater.download(); return updater.getState(); });
  ipcMain.handle('updates:install', () => updater.install());
  ipcMain.handle('updates:open-releases', () => updater.openReleases());

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
