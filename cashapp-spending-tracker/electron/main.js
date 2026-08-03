'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { Store } = require('../lib/store');
const { CredentialStore } = require('../lib/credentials');
const { syncCashAppEmails, testConnection } = require('../lib/gmailSync');

const SYNC_INTERVAL_MS = 15 * 60 * 1000;

let mainWindow;
let store;
let credentials;
let syncTimer;

function dataPath(name) {
  return path.join(app.getPath('userData'), name);
}

async function runSync() {
  const creds = credentials.load();
  if (!creds) return { ok: false, error: 'No Gmail credentials saved yet.' };

  const settings = store.getSettings();
  try {
    const { transactions, scanned } = await syncCashAppEmails({
      email: creds.email,
      appPassword: creds.appPassword,
      senderDomains: settings.senderDomains,
      since: settings.lastSyncedAt,
    });
    const added = store.addTransactions(transactions);
    store.updateSettings({ lastSyncedAt: new Date().toISOString() });
    return { ok: true, scanned, added };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function notifyRenderer(result) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('sync:completed', result);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 760,
    minHeight: 560,
    title: 'Cash App Spending Tracker',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
}

app.whenReady().then(() => {
  store = new Store(dataPath('data.json'));
  credentials = new CredentialStore(dataPath('credentials.json'));
  createWindow();

  // Sync shortly after launch, then on a recurring interval.
  setTimeout(() => runSync().then(notifyRenderer), 3000);
  syncTimer = setInterval(() => runSync().then(notifyRenderer), SYNC_INTERVAL_MS);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (syncTimer) clearInterval(syncTimer);
  if (process.platform !== 'darwin') app.quit();
});

// ---- IPC handlers ----

ipcMain.handle('credentials:save', async (_event, { email, appPassword }) => {
  await testConnection({ email, appPassword }); // throws on bad login before we save anything
  credentials.save({ email, appPassword });
  return { ok: true };
});

ipcMain.handle('credentials:status', () => {
  const email = credentials.getEmailOnly();
  return { configured: !!email, email };
});

ipcMain.handle('credentials:clear', () => {
  credentials.clear();
  return { ok: true };
});

ipcMain.handle('sync:run', () => runSync());

ipcMain.handle('settings:get', () => store.getSettings());
ipcMain.handle('settings:set', (_event, patch) => store.updateSettings(patch));

ipcMain.handle('transactions:get', () => store.getTransactions());
ipcMain.handle('transactions:setCategory', (_event, { id, category }) => store.setTransactionCategory(id, category));
ipcMain.handle('transactions:delete', (_event, { id }) => store.deleteTransaction(id));

ipcMain.handle('summary:get', () => store.getDailySummary());
