'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cashapp', {
  saveCredentials: (email, appPassword) => ipcRenderer.invoke('credentials:save', { email, appPassword }),
  credentialsStatus: () => ipcRenderer.invoke('credentials:status'),
  clearCredentials: () => ipcRenderer.invoke('credentials:clear'),

  syncNow: () => ipcRenderer.invoke('sync:run'),
  onSyncCompleted: (callback) => {
    ipcRenderer.on('sync:completed', (_event, result) => callback(result));
  },

  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  getTransactions: () => ipcRenderer.invoke('transactions:get'),
  setTransactionCategory: (id, category) => ipcRenderer.invoke('transactions:setCategory', { id, category }),
  deleteTransaction: (id) => ipcRenderer.invoke('transactions:delete', { id }),

  getSummary: () => ipcRenderer.invoke('summary:get'),
});
