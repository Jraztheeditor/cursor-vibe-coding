'use strict';

// Plain node test runner, no framework needed: `node test/parser.test.js`.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseCashAppEmail } = require('../lib/parser');
const { Store } = require('../lib/store');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

test('card purchase', () => {
  const txn = parseCashAppEmail({ subject: 'You spent $12.34 at Starbucks', date: '2026-08-01T12:00:00Z' });
  assert.strictEqual(txn.type, 'card_purchase');
  assert.strictEqual(txn.amount, 12.34);
  assert.strictEqual(txn.counterparty, 'Starbucks');
});

test('sent payment', () => {
  const txn = parseCashAppEmail({ subject: 'You paid $20.00 to John Doe', date: '2026-08-01T12:00:00Z' });
  assert.strictEqual(txn.type, 'sent');
  assert.strictEqual(txn.amount, 20);
  assert.strictEqual(txn.counterparty, 'John Doe');
});

test('received payment (you received from)', () => {
  const txn = parseCashAppEmail({ subject: 'You received $5.00 from Jane Smith', date: '2026-08-01T12:00:00Z' });
  assert.strictEqual(txn.type, 'received');
  assert.strictEqual(txn.amount, 5);
  assert.strictEqual(txn.counterparty, 'Jane Smith');
});

test('received payment (X sent you)', () => {
  const txn = parseCashAppEmail({ subject: 'Jane Smith sent you $5.00', date: '2026-08-01T12:00:00Z' });
  assert.strictEqual(txn.type, 'received');
  assert.strictEqual(txn.amount, 5);
  assert.strictEqual(txn.counterparty, 'Jane Smith');
});

test('deposit', () => {
  const txn = parseCashAppEmail({ subject: 'You added $50.00 to your Cash App balance', date: '2026-08-01T12:00:00Z' });
  assert.strictEqual(txn.type, 'deposit');
  assert.strictEqual(txn.amount, 50);
});

test('cash out', () => {
  const txn = parseCashAppEmail({ subject: 'You cashed out $100.00', date: '2026-08-01T12:00:00Z' });
  assert.strictEqual(txn.type, 'cashout');
  assert.strictEqual(txn.amount, 100);
});

test('refund', () => {
  const txn = parseCashAppEmail({ subject: "You're refunded $8.99 by Amazon", date: '2026-08-01T12:00:00Z' });
  assert.strictEqual(txn.type, 'refund');
  assert.strictEqual(txn.amount, 8.99);
  assert.strictEqual(txn.counterparty, 'Amazon');
});

test('unrecognized email returns null', () => {
  const txn = parseCashAppEmail({ subject: 'Welcome to Cash App!', date: '2026-08-01T12:00:00Z' });
  assert.strictEqual(txn, null);
});

test('falls back to body text when subject does not match', () => {
  const txn = parseCashAppEmail({
    subject: 'Receipt',
    text: 'You spent $3.50 at Corner Store.',
    date: '2026-08-01T12:00:00Z',
  });
  assert.strictEqual(txn.type, 'card_purchase');
  assert.strictEqual(txn.amount, 3.5);
});

// ---- store: rolling budget pool ----

function withTempStore(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cashapp-test-'));
  const store = new Store(path.join(dir, 'data.json'));
  try {
    fn(store);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Dates relative to "now" so these tests pass regardless of what day they run on.
function daysAgo(n) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  d.setUTCHours(12, 0, 0, 0);
  return { iso: d.toISOString(), day: d.toISOString().slice(0, 10) };
}

test('under-budget day banks the leftover into the pool', () => {
  withTempStore((store) => {
    store.updateSettings({ dailyBudget: 25 });
    const twoDaysAgo = daysAgo(2);
    store.addTransactions([
      { type: 'card_purchase', amount: 10, counterparty: 'Coffee', date: twoDaysAgo.iso, sourceId: 'a' },
    ]);
    const entry = store.getDailySummary().find((d) => d.day === twoDaysAgo.day);
    assert.strictEqual(entry.spent, 10);
    assert.strictEqual(entry.dayVariance, 15);
    assert.strictEqual(entry.poolBalance, 15);
  });
});

test('pool carries forward and absorbs an over-budget day', () => {
  withTempStore((store) => {
    store.updateSettings({ dailyBudget: 25 });
    const dayA = daysAgo(2);
    const dayB = daysAgo(1);
    store.addTransactions([
      { type: 'card_purchase', amount: 10, counterparty: 'Coffee', date: dayA.iso, sourceId: 'a' },
      { type: 'card_purchase', amount: 40, counterparty: 'Dinner', date: dayB.iso, sourceId: 'b' },
    ]);
    const summary = store.getDailySummary();
    const entryA = summary.find((d) => d.day === dayA.day);
    const entryB = summary.find((d) => d.day === dayB.day);
    assert.strictEqual(entryA.poolBalance, 15); // banked $15 on day A
    assert.strictEqual(entryB.dayVariance, -15); // spent $15 over budget on day B
    assert.strictEqual(entryB.poolBalance, 0); // pool absorbs the overage exactly
  });
});

test('a day with zero transactions still banks a full day of budget', () => {
  withTempStore((store) => {
    store.updateSettings({ dailyBudget: 25 });
    const dayA = daysAgo(2);
    const dayC = daysAgo(0);
    const dayB = daysAgo(1);
    store.addTransactions([
      { type: 'card_purchase', amount: 10, counterparty: 'Coffee', date: dayA.iso, sourceId: 'a' },
      { type: 'card_purchase', amount: 10, counterparty: 'Snack', date: dayC.iso, sourceId: 'b' },
    ]);
    const summary = store.getDailySummary();
    assert.strictEqual(summary.length, 3); // dayA, dayB (implicit), dayC
    const middle = summary.find((d) => d.day === dayB.day);
    assert.strictEqual(middle.spent, 0);
    assert.strictEqual(middle.dayVariance, 25);
  });
});

test('re-adding the same sourceId does not double count', () => {
  withTempStore((store) => {
    const txn = { type: 'card_purchase', amount: 10, counterparty: 'Coffee', date: daysAgo(0).iso, sourceId: 'a' };
    store.addTransactions([txn]);
    const added = store.addTransactions([txn]);
    assert.strictEqual(added, 0);
    assert.strictEqual(store.getTransactions().length, 1);
  });
});

test('setting a category is remembered for future transactions from the same counterparty', () => {
  withTempStore((store) => {
    store.addTransactions([
      { type: 'card_purchase', amount: 10, counterparty: 'Starbucks', date: daysAgo(1).iso, sourceId: 'a' },
    ]);
    const [txn] = store.getTransactions();
    store.setTransactionCategory(txn.id, 'Food & Drink');

    store.addTransactions([
      { type: 'card_purchase', amount: 6, counterparty: 'Starbucks', date: daysAgo(0).iso, sourceId: 'b' },
    ]);
    const second = store.getTransactions().find((t) => t.sourceId === 'b');
    assert.strictEqual(second.category, 'Food & Drink');
  });
});

console.log(`\n${passed} tests passed`);
