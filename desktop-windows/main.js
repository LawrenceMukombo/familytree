const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SERVER_URL = (process.env.KINWEAVE_SERVER_URL || 'https://familytree.lamtoninvestments.com').replace(/\/+$/, '');
const OTA_ROOT = () => path.join(app.getPath('userData'), 'ota-web');
const OTA_STAGING = () => path.join(app.getPath('userData'), 'ota-staging');
const OTA_BACKUP = () => path.join(app.getPath('userData'), 'ota-backup');

let mainWindow = null;
let otaSyncInFlight = null;

function readJsonSafe(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {
    // ignore corrupt JSON
  }
  return null;
}

function getLocalOtaVersion() {
  return readJsonSafe(path.join(OTA_ROOT(), 'version.json'));
}

function getBundledVersion() {
  return readJsonSafe(path.join(__dirname, 'web', 'version.json'));
}

function resolveOfflineEntryFile() {
  const otaIndex = path.join(OTA_ROOT(), 'index.html');
  if (fs.existsSync(otaIndex)) {
    return otaIndex;
  }
  return path.join(__dirname, 'web', 'index.html');
}

function safeRelativePath(relPath) {
  if (!relPath || typeof relPath !== 'string') return null;
  const normalized = path.posix.normalize(relPath).replace(/^\/+/, '');
  if (!normalized || normalized.startsWith('..') || normalized.includes('/../')) return null;
  return normalized;
}

async function fetchWithTimeout(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { cache: 'no-store', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function syncOtaBundle(force = false) {
  if (otaSyncInFlight) return otaSyncInFlight;

  otaSyncInFlight = (async () => {
    try {
      const resp = await fetchWithTimeout(`${SERVER_URL}/api/ota/manifest`, 12000);
      if (!resp.ok) {
        return { ok: false, updated: false, message: `Server returned HTTP ${resp.status}` };
      }
      const payload = await resp.json();
      const manifest = payload && payload.success && payload.data ? payload.data : null;
      if (!manifest || !manifest.buildId || !Array.isArray(manifest.files) || manifest.files.length === 0) {
        return { ok: false, updated: false, message: 'Invalid OTA manifest from server.' };
      }

      const currentOta = getLocalOtaVersion();
      if (!force && currentOta && currentOta.buildId === manifest.buildId && fs.existsSync(path.join(OTA_ROOT(), 'index.html'))) {
        return {
          ok: true,
          updated: false,
          buildId: manifest.buildId,
          version: manifest.version || '1.1.0',
          message: 'KinWeave is already up to date.',
        };
      }

      const stagingDir = OTA_STAGING();
      fs.rmSync(stagingDir, { recursive: true, force: true });
      fs.mkdirSync(stagingDir, { recursive: true });

      for (const fileEntry of manifest.files) {
        const rel = safeRelativePath(fileEntry.path);
        if (!rel) throw new Error(`Unsafe OTA path: ${fileEntry.path}`);
        const fileResp = await fetchWithTimeout(`${SERVER_URL}/${rel}`, 20000);
        if (!fileResp.ok) throw new Error(`Failed downloading ${rel} (HTTP ${fileResp.status})`);
        const buf = Buffer.from(await fileResp.arrayBuffer());
        if (fileEntry.sha256) {
          const actualHash = crypto.createHash('sha256').update(buf).digest('hex');
          if (actualHash !== fileEntry.sha256) {
            throw new Error(`Integrity check failed for ${rel}`);
          }
        }
        const dest = path.join(stagingDir, ...rel.split('/'));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, buf);
      }

      // Ensure index.html exists before swapping
      if (!fs.existsSync(path.join(stagingDir, 'index.html'))) {
        throw new Error('Downloaded OTA bundle is missing index.html');
      }

      const targetDir = OTA_ROOT();
      const backupDir = OTA_BACKUP();
      fs.rmSync(backupDir, { recursive: true, force: true });
      if (fs.existsSync(targetDir)) {
        fs.renameSync(targetDir, backupDir);
      }
      try {
        fs.renameSync(stagingDir, targetDir);
        fs.rmSync(backupDir, { recursive: true, force: true });
      } catch (swapErr) {
        if (fs.existsSync(backupDir) && !fs.existsSync(targetDir)) {
          fs.renameSync(backupDir, targetDir);
        }
        throw swapErr;
      }

      return {
        ok: true,
        updated: true,
        buildId: manifest.buildId,
        version: manifest.version || '1.1.0',
        notes: manifest.notes || 'Latest KinWeave OTA update installed.',
        message: `Updated offline & live OTA bundle to ${manifest.buildId}.`,
      };
    } catch (err) {
      return {
        ok: false,
        updated: false,
        message: err && err.message ? err.message : 'Unable to reach update server.',
      };
    } finally {
      otaSyncInFlight = null;
    }
  })();

  return otaSyncInFlight;
}

async function loadBestAvailableApp(win, clearHttpCache = false) {
  if (!win || win.isDestroyed()) return;
  if (clearHttpCache) {
    try {
      await win.webContents.session.clearCache();
    } catch {
      // non-fatal
    }
  }
  try {
    await win.loadURL(SERVER_URL);
  } catch {
    await win.loadFile(resolveOfflineEntryFile());
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 760,
    minHeight: 560,
    title: 'KinWeave Family Tree',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  mainWindow = win;

  // Load live server (instant OTA when online) with seamless fallback to latest OTA-cached offline bundle
  void loadBestAvailableApp(win, false).then(() => {
    // Sync SHA-256 verified OTA offline bundle in background so offline launches always have the latest release
    void syncOtaBundle(false);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
}

async function handleMenuCheckUpdates() {
  const result = await syncOtaBundle(false);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (result.updated) {
    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'KinWeave OTA Update Ready',
      message: `A new KinWeave update (${result.version} • ${result.buildId}) was downloaded and verified.`,
      detail: result.notes || 'Reload now to apply the latest features without reinstalling.',
      buttons: ['Reload & Apply Now', 'Later'],
      defaultId: 0,
    });
    if (choice.response === 0) {
      await loadBestAvailableApp(mainWindow, true);
    }
  } else if (result.ok) {
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'KinWeave is Up to Date',
      message: 'You are running the latest KinWeave Family Tree release.',
      detail: `Active OTA build: ${result.buildId || 'live'}`,
      buttons: ['OK'],
    });
  } else {
    await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Unable to Check for Updates',
      message: 'Could not reach the KinWeave update server right now.',
      detail: `${result.message}\n\nYou can keep working offline — KinWeave will automatically update when you reconnect.`,
      buttons: ['OK'],
    });
  }
}

function buildAccessibleMenu() {
  const template = [
    {
      label: '&File',
      submenu: [{ role: 'quit', label: 'E&xit KinWeave' }],
    },
    {
      label: '&Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: '&View',
      submenu: [
        { role: 'reload' },
        {
          label: 'Force Refresh Latest OTA Update',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => {
            if (mainWindow) {
              void syncOtaBundle(true).then(() => loadBestAvailableApp(mainWindow, true));
            }
          },
        },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: '&Help',
      submenu: [
        {
          label: 'Check for OTA Updates…',
          click: () => void handleMenuCheckUpdates(),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('kinweave:ota-status', () => {
  const ota = getLocalOtaVersion();
  const bundled = getBundledVersion();
  return {
    platform: 'windows',
    shellVersion: app.getVersion(),
    otaCapable: true,
    serverUrl: SERVER_URL,
    cachedOtaBuildId: ota ? ota.buildId : null,
    bundledBuildId: bundled ? bundled.buildId : null,
  };
});

ipcMain.handle('kinweave:ota-check', async () => {
  return syncOtaBundle(false);
});

ipcMain.handle('kinweave:ota-apply', async () => {
  const result = await syncOtaBundle(true);
  if (mainWindow && !mainWindow.isDestroyed()) {
    await loadBestAvailableApp(mainWindow, true);
  }
  return result;
});

app.whenReady().then(() => {
  buildAccessibleMenu();
  createWindow();

  // Periodic background OTA check every 30 minutes
  const interval = setInterval(() => {
    void syncOtaBundle(false);
  }, 30 * 60 * 1000);
  interval.unref();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
