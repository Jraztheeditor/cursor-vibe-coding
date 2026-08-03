'use strict';

const fs = require('fs');
const path = require('path');
const { safeStorage } = require('electron');

// Stores the Gmail App Password encrypted at rest via Electron's safeStorage,
// which on macOS is backed by the system Keychain. The file on disk only
// ever contains ciphertext, never the plaintext password.
class CredentialStore {
  constructor(filePath) {
    this.filePath = filePath;
  }

  save({ email, appPassword }) {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('OS-level credential encryption is unavailable on this machine.');
    }
    const encrypted = safeStorage.encryptString(appPassword);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify({ email, encrypted: encrypted.toString('base64') }));
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const appPassword = safeStorage.decryptString(Buffer.from(raw.encrypted, 'base64'));
      return { email: raw.email, appPassword };
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  getEmailOnly() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return raw.email;
    } catch {
      return null;
    }
  }

  clear() {
    try {
      fs.unlinkSync(this.filePath);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
}

module.exports = { CredentialStore };
