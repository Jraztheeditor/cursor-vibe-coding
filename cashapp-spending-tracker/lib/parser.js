'use strict';

// Best-effort parser for Cash App transaction e-mails.
//
// Cash App has no public API for personal transaction history, so this app
// reads the transactional e-mails Cash App sends to your inbox and extracts
// structured transactions from the subject/body text. Cash App does not
// publish a stable schema for these e-mails, so the patterns below are based
// on commonly reported wording and WILL need tightening against your real
// e-mails. See README.md "Improving the parser" for how to do that with
// zero code changes to the regexes not covered here.

const AMOUNT = String.raw`\$([0-9][0-9,]*\.\d{2})`;

function toNumber(amountStr) {
  return Number(amountStr.replace(/,/g, ''));
}

function cleanName(name) {
  return name.replace(/["'.,]+$/, '').trim();
}

// Each rule is tried against the subject, then the plain-text body.
// `type` groups transactions for the spend/income math in lib/store.js.
const RULES = [
  {
    type: 'card_purchase',
    regex: new RegExp(`you spent ${AMOUNT} at (.+?)(?:\\.\\s|\\.$|$)`, 'i'),
    extract: (m) => ({ amount: toNumber(m[1]), counterparty: cleanName(m[2]) }),
  },
  {
    type: 'card_purchase',
    regex: new RegExp(`your cash card payment of ${AMOUNT} to (.+?)(?:\\.\\s|\\.$|$)`, 'i'),
    extract: (m) => ({ amount: toNumber(m[1]), counterparty: cleanName(m[2]) }),
  },
  {
    type: 'sent',
    regex: new RegExp(`you (?:paid|sent) ${AMOUNT} to (.+?)(?:\\s+for\\s.*|\\.\\s|\\.$|$)`, 'i'),
    extract: (m) => ({ amount: toNumber(m[1]), counterparty: cleanName(m[2]) }),
  },
  {
    type: 'received',
    regex: new RegExp(`you received ${AMOUNT} from (.+?)(?:\\.\\s|\\.$|$)`, 'i'),
    extract: (m) => ({ amount: toNumber(m[1]), counterparty: cleanName(m[2]) }),
  },
  {
    type: 'received',
    // "John Doe sent you $20.00" / "John Doe paid you $20.00"
    regex: new RegExp(`^(.+?) (?:sent|paid) you ${AMOUNT}`, 'i'),
    extract: (m) => ({ amount: toNumber(m[2]), counterparty: cleanName(m[1]) }),
  },
  {
    type: 'deposit',
    regex: new RegExp(`you added ${AMOUNT} to your cash app balance`, 'i'),
    extract: (m) => ({ amount: toNumber(m[1]), counterparty: 'Cash App balance' }),
  },
  {
    type: 'cashout',
    regex: new RegExp(`you (?:cashed out|withdrew) ${AMOUNT}`, 'i'),
    extract: (m) => ({ amount: toNumber(m[1]), counterparty: 'Linked bank' }),
  },
  {
    type: 'refund',
    regex: new RegExp(`you(?:'re| were) refunded ${AMOUNT}(?: by (.+?))?(?:\\.\\s|\\.$|$)`, 'i'),
    extract: (m) => ({ amount: toNumber(m[1]), counterparty: m[2] ? cleanName(m[2]) : 'Refund' }),
  },
];

// Transaction types that count as money leaving the account ("spending").
const SPEND_TYPES = new Set(['card_purchase', 'sent']);
// Types that offset spend (money coming back) without counting as income.
const OFFSET_TYPES = new Set(['refund']);
// Types that are neither spend nor a P2P inflow (moving money between
// Cash App and the linked bank, not spending it).
const TRANSFER_TYPES = new Set(['deposit', 'cashout']);

function isSpend(type) {
  return SPEND_TYPES.has(type);
}

function isOffset(type) {
  return OFFSET_TYPES.has(type);
}

function isTransfer(type) {
  return TRANSFER_TYPES.has(type);
}

/**
 * @param {{subject?: string, text?: string, date: string|Date, id?: string}} email
 * @returns {null | {type: string, amount: number, counterparty: string, date: string, sourceId: string, subject: string}}
 */
function parseCashAppEmail(email) {
  const subject = (email.subject || '').trim();
  const text = (email.text || '').trim();

  for (const rule of RULES) {
    const subjectMatch = subject.match(rule.regex);
    const bodyMatch = !subjectMatch && text ? text.match(rule.regex) : null;
    const match = subjectMatch || bodyMatch;
    if (match) {
      const { amount, counterparty } = rule.extract(match);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      return {
        type: rule.type,
        amount,
        counterparty: counterparty || 'Unknown',
        date: new Date(email.date).toISOString(),
        sourceId: email.id || '',
        subject,
      };
    }
  }
  return null;
}

module.exports = { parseCashAppEmail, isSpend, isOffset, isTransfer, RULES };
