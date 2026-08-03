'use strict';

const fs = require('fs');
const path = require('path');
const { isSpend, isOffset } = require('./parser');

const DEFAULT_STATE = {
  transactions: [], // { id, type, amount, counterparty, category, date, subject, sourceId }
  settings: {
    dailyBudget: 25,
    categoryMap: {}, // lowercased counterparty -> last-used category
    lastSyncedAt: null,
    lastSeenUid: null, // IMAP UID high-water mark, per mailbox
  },
};

function addDaysUTC(dayStr, n) {
  const d = new Date(`${dayStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

class Store {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        transactions: parsed.transactions || [],
        settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) },
      };
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error('Failed to read store, starting fresh:', err.message);
      }
      return JSON.parse(JSON.stringify(DEFAULT_STATE));
    }
  }

  _save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    fs.renameSync(tmp, this.filePath);
  }

  getSettings() {
    return this.state.settings;
  }

  updateSettings(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    this._save();
    return this.state.settings;
  }

  getTransactions() {
    return [...this.state.transactions].sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  // Adds transactions that aren't already present (dedup by sourceId).
  // Auto-applies a remembered category if this counterparty has been seen before.
  addTransactions(newTxns) {
    const existingIds = new Set(this.state.transactions.map((t) => t.sourceId));
    let added = 0;
    for (const txn of newTxns) {
      if (txn.sourceId && existingIds.has(txn.sourceId)) continue;
      const key = txn.counterparty.toLowerCase();
      const record = {
        id: txn.sourceId || `${txn.date}-${Math.random().toString(36).slice(2, 8)}`,
        ...txn,
        category: this.state.settings.categoryMap[key] || null,
      };
      this.state.transactions.push(record);
      existingIds.add(record.sourceId);
      added += 1;
    }
    if (added > 0) this._save();
    return added;
  }

  setTransactionCategory(id, category) {
    const txn = this.state.transactions.find((t) => t.id === id);
    if (!txn) return null;
    txn.category = category;
    if (category) {
      this.state.settings.categoryMap[txn.counterparty.toLowerCase()] = category;
    }
    this._save();
    return txn;
  }

  deleteTransaction(id) {
    const before = this.state.transactions.length;
    this.state.transactions = this.state.transactions.filter((t) => t.id !== id);
    if (this.state.transactions.length !== before) this._save();
  }

  // Daily rollup with a rolling budget pool: any day you spend under the
  // daily budget, the leftover carries forward into `poolBalance`; any day
  // you go over, the overage is drawn from that same pool. `poolBalance` is
  // the cumulative, running number — `dayVariance` is just that one day's
  // budget minus spend. Days with zero transactions still count (as a full
  // day of budget banked into the pool), so the range spans from the first
  // transaction's day through today.
  getDailySummary() {
    const budget = this.state.settings.dailyBudget;
    const byDay = {};
    for (const txn of this.state.transactions) {
      const day = txn.date.slice(0, 10);
      if (!byDay[day]) byDay[day] = { spent: 0, income: 0, transactions: [] };
      const bucket = byDay[day];
      bucket.transactions.push(txn);
      if (isSpend(txn.type)) bucket.spent += txn.amount;
      else if (isOffset(txn.type)) bucket.spent -= txn.amount;
      else if (txn.type === 'received') bucket.income += txn.amount;
    }

    const days = Object.keys(byDay).sort();
    if (days.length === 0) return [];

    const startDay = days[0];
    const today = new Date().toISOString().slice(0, 10);
    const endDay = today > startDay ? today : startDay;

    const summary = [];
    let poolBalance = 0;
    for (let day = startDay; day <= endDay; day = addDaysUTC(day, 1)) {
      const bucket = byDay[day] || { spent: 0, income: 0, transactions: [] };
      const dayVariance = budget - bucket.spent;
      poolBalance += dayVariance;
      summary.push({
        day,
        spent: bucket.spent,
        income: bucket.income,
        budget,
        dayVariance,
        poolBalance,
        transactions: bucket.transactions,
      });
    }
    return summary.reverse(); // most recent first
  }
}

module.exports = { Store, DEFAULT_STATE };
