'use strict';

const CATEGORIES = [
  'Food & Drink',
  'Groceries',
  'Transport',
  'Entertainment',
  'Shopping',
  'Bills & Utilities',
  'Transfer',
  'Other',
];

const TYPE_LABELS = {
  card_purchase: 'Card purchase',
  sent: 'Sent',
  received: 'Received',
  deposit: 'Added cash',
  cashout: 'Cash out',
  refund: 'Refund',
};

const SPEND_TYPES = new Set(['card_purchase', 'sent']);

function formatMoney(n) {
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.abs(n).toFixed(2)}`;
}

function formatDay(dayStr) {
  const d = new Date(`${dayStr}T00:00:00Z`);
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function setStatValue(el, value, { positiveIsGood = true } = {}) {
  el.textContent = formatMoney(value);
  el.classList.remove('positive', 'negative');
  if (value > 0) el.classList.add(positiveIsGood ? 'positive' : 'negative');
  else if (value < 0) el.classList.add(positiveIsGood ? 'negative' : 'positive');
}

async function refreshDashboard() {
  const [summary, settings] = await Promise.all([window.cashapp.getSummary(), window.cashapp.getSettings()]);

  document.getElementById('empty-hint').classList.toggle('hidden', summary.length > 0);

  const poolValueEl = document.getElementById('pool-value');
  const poolBalance = summary.length > 0 ? summary[0].poolBalance : 0;
  setStatValue(poolValueEl, poolBalance);

  const today = new Date().toISOString().slice(0, 10);
  const todayEntry = summary.find((d) => d.day === today);
  const spentToday = todayEntry ? todayEntry.spent : 0;
  const varianceToday = settings.dailyBudget - spentToday;

  document.getElementById('today-budget-value').textContent = formatMoney(settings.dailyBudget);
  document.getElementById('today-sub').textContent = `Spent ${formatMoney(spentToday)} so far today`;
  setStatValue(document.getElementById('today-variance-value'), varianceToday);

  renderDayList(summary);
}

function renderDayList(summary) {
  const container = document.getElementById('day-list');
  container.innerHTML = '';

  for (const day of summary) {
    const details = document.createElement('details');
    details.className = 'day-card';

    const summaryEl = document.createElement('summary');
    summaryEl.className = 'day-summary';
    summaryEl.innerHTML = `
      <div><span class="col-label">Date</span>${formatDay(day.day)}</div>
      <div><span class="col-label">Transactions</span>${day.transactions.length}</div>
      <div><span class="col-label">Spent</span>${formatMoney(day.spent)}</div>
      <div><span class="col-label">Day variance</span>${formatMoney(day.dayVariance)}</div>
      <div><span class="col-label">Pool after</span>${formatMoney(day.poolBalance)}</div>
    `;
    details.appendChild(summaryEl);

    const table = document.createElement('table');
    table.className = 'txn-table';
    table.innerHTML = `
      <thead>
        <tr><th>Type</th><th>Counterparty</th><th>Amount</th><th>Category</th><th></th></tr>
      </thead>
      <tbody></tbody>
    `;
    const tbody = table.querySelector('tbody');
    for (const txn of day.transactions) {
      tbody.appendChild(renderTransactionRow(txn));
    }
    details.appendChild(table);
    container.appendChild(details);
  }
}

function renderTransactionRow(txn) {
  const tr = document.createElement('tr');

  const typeTd = document.createElement('td');
  typeTd.textContent = TYPE_LABELS[txn.type] || txn.type;
  tr.appendChild(typeTd);

  const counterpartyTd = document.createElement('td');
  counterpartyTd.textContent = txn.counterparty;
  tr.appendChild(counterpartyTd);

  const amountTd = document.createElement('td');
  amountTd.textContent = formatMoney(txn.amount);
  amountTd.className = SPEND_TYPES.has(txn.type) ? 'amount-out' : 'amount-in';
  tr.appendChild(amountTd);

  const categoryTd = document.createElement('td');
  const select = document.createElement('select');
  select.className = 'category-select';
  const blankOption = document.createElement('option');
  blankOption.value = '';
  blankOption.textContent = 'Uncategorized';
  select.appendChild(blankOption);
  for (const cat of CATEGORIES) {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    if (txn.category === cat) opt.selected = true;
    select.appendChild(opt);
  }
  select.addEventListener('change', async () => {
    await window.cashapp.setTransactionCategory(txn.id, select.value || null);
  });
  categoryTd.appendChild(select);
  tr.appendChild(categoryTd);

  const actionsTd = document.createElement('td');
  const deleteBtn = document.createElement('button');
  deleteBtn.className = 'link-btn';
  deleteBtn.textContent = 'Remove';
  deleteBtn.addEventListener('click', async () => {
    await window.cashapp.deleteTransaction(txn.id);
    refreshDashboard();
  });
  actionsTd.appendChild(deleteBtn);
  tr.appendChild(actionsTd);

  return tr;
}

function setSyncStatus(text) {
  document.getElementById('sync-status').textContent = text;
}

async function runSync() {
  setSyncStatus('Syncing…');
  const result = await window.cashapp.syncNow();
  applySyncResult(result);
  await refreshDashboard();
}

function applySyncResult(result) {
  if (!result.ok) {
    setSyncStatus(`Sync failed: ${result.error}`);
    return;
  }
  const now = new Date().toLocaleTimeString();
  setSyncStatus(`Synced ${now} — scanned ${result.scanned}, added ${result.added}`);
}

// ---- Settings modal ----

function openSettings() {
  document.getElementById('settings-modal').classList.remove('hidden');
}

function closeSettings() {
  document.getElementById('settings-modal').classList.add('hidden');
}

async function loadSettingsForm() {
  const settings = await window.cashapp.getSettings();
  document.getElementById('daily-budget-input').value = settings.dailyBudget;

  const status = await window.cashapp.credentialsStatus();
  const statusEl = document.getElementById('connection-status');
  if (status.configured) {
    statusEl.textContent = `Connected as ${status.email}`;
    statusEl.className = 'field-status ok';
  } else {
    statusEl.textContent = 'Not connected yet.';
    statusEl.className = 'field-status';
  }
}

function wireSettingsForm() {
  document.getElementById('save-budget-btn').addEventListener('click', async () => {
    const value = Number(document.getElementById('daily-budget-input').value);
    const status = document.getElementById('budget-status');
    if (!Number.isFinite(value) || value < 0) {
      status.textContent = 'Enter a valid non-negative number.';
      status.className = 'field-status error';
      return;
    }
    await window.cashapp.setSettings({ dailyBudget: value });
    status.textContent = 'Saved.';
    status.className = 'field-status ok';
    refreshDashboard();
  });

  document.getElementById('save-credentials-btn').addEventListener('click', async () => {
    const email = document.getElementById('gmail-email-input').value.trim();
    const appPassword = document.getElementById('gmail-app-password-input').value.trim();
    const status = document.getElementById('credentials-status');
    if (!email || !appPassword) {
      status.textContent = 'Enter both your Gmail address and an App Password.';
      status.className = 'field-status error';
      return;
    }
    status.textContent = 'Testing connection…';
    status.className = 'field-status';
    try {
      await window.cashapp.saveCredentials(email, appPassword);
      status.textContent = 'Connected. You can close Settings and sync now.';
      status.className = 'field-status ok';
      document.getElementById('gmail-app-password-input').value = '';
      loadSettingsForm();
    } catch (err) {
      status.textContent = `Connection failed: ${err.message}`;
      status.className = 'field-status error';
    }
  });

  document.getElementById('clear-credentials-btn').addEventListener('click', async () => {
    await window.cashapp.clearCredentials();
    document.getElementById('gmail-email-input').value = '';
    document.getElementById('gmail-app-password-input').value = '';
    loadSettingsForm();
  });
}

// ---- Wire up ----

document.getElementById('sync-now-btn').addEventListener('click', runSync);
document.getElementById('settings-btn').addEventListener('click', () => {
  loadSettingsForm();
  openSettings();
});
document.getElementById('close-settings-btn').addEventListener('click', closeSettings);

wireSettingsForm();
window.cashapp.onSyncCompleted((result) => {
  applySyncResult(result);
  refreshDashboard();
});

refreshDashboard();
