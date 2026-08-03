'use strict';

const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { parseCashAppEmail } = require('./parser');

// Cash App's actual sending domain(s) aren't publicly documented and can
// change. Adjust this list (via settings) if real emails come from
// something else — check the "From" address on an actual Cash App e-mail
// in Gmail and add its domain here.
const DEFAULT_SENDER_DOMAINS = ['cash.app', 'square.com'];

function buildClient({ email, appPassword }) {
  return new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: email, pass: appPassword },
    logger: false,
  });
}

async function testConnection({ email, appPassword }) {
  const client = buildClient({ email, appPassword });
  await client.connect();
  await client.logout();
  return true;
}

/**
 * Scans Gmail (via IMAP) for Cash App transaction e-mails and parses them.
 * @param {{email: string, appPassword: string, senderDomains?: string[], since?: string|Date}} opts
 */
async function syncCashAppEmails({ email, appPassword, senderDomains = DEFAULT_SENDER_DOMAINS, since }) {
  const client = buildClient({ email, appPassword });
  const transactions = [];
  let scanned = 0;

  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const searchCriteria = { or: senderDomains.map((domain) => ({ from: domain })) };
      if (since) searchCriteria.since = new Date(since);

      const uids = await client.search(searchCriteria, { uid: true });
      if (uids && uids.length > 0) {
        scanned = uids.length;
        for await (const message of client.fetch(uids, { source: true, envelope: true }, { uid: true })) {
          const parsed = await simpleParser(message.source);
          const txn = parseCashAppEmail({
            id: `gmail-${message.uid}`,
            subject: parsed.subject || '',
            text: parsed.text || '',
            date: parsed.date || message.envelope?.date || new Date(),
          });
          if (txn) transactions.push(txn);
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }

  return { transactions, scanned };
}

module.exports = { syncCashAppEmails, testConnection, DEFAULT_SENDER_DOMAINS };
