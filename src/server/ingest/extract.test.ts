import { expect, test } from 'bun:test';
import { extractTransaction } from './extract';

test('extracts incoming PayLah push notification as income with sender as payee', () => {
  const res = extractTransaction({
    sender: 'DBS PayLah!',
    subject: 'DBS PayLah!',
    body: 'alex has sent you S$25.50.',
    receivedAt: '2026-01-15T08:30:00+08:00',
  });

  expect(res.issuer).toBe('DBS');
  expect(res.direction).toBe('income');
  expect(res.amount).toBe(25.5);
  expect(res.currency).toBe('SGD');
  expect(res.rawPayee).toBe('alex');
  expect(res.payee).toBe('alex');
  expect(res.alertKey).toBe('dbs paylah!|dbs paylah');
});

test('extracts incoming notification with multi-word name, thousands separator, and trailing text', () => {
  const res = extractTransaction({
    sender: 'DBS PayLah!',
    subject: 'DBS PayLah!',
    body: 'Alex Tan has sent you S$1,234.50. Dinner split',
  });

  expect(res.direction).toBe('income');
  expect(res.amount).toBe(1234.5);
  expect(res.currency).toBe('SGD');
  expect(res.payee).toBe('Alex Tan');
});

test('extracts "received <amount> from <name>" and "paid <amount> to <merchant>" notifications', () => {
  const incoming = extractTransaction({
    sender: 'DBS PayLah!',
    subject: 'DBS PayLah!',
    body: 'You received S$18.00 from sam.',
  });
  expect(incoming.direction).toBe('income');
  expect(incoming.amount).toBe(18);
  expect(incoming.payee).toBe('sam');

  const outgoing = extractTransaction({
    sender: 'DBS PayLah!',
    subject: 'DBS PayLah!',
    body: 'You have paid S$12.40 to Kopi Stall.',
  });
  expect(outgoing.direction).toBe('expense');
  expect(outgoing.amount).toBe(12.4);
  expect(outgoing.payee).toBe('Kopi Stall');
});

test('does not misclassify generic "sent you this alert" expense emails as income', () => {
  const res = extractTransaction({
    sender: 'alerts@examplebank.com',
    subject: 'Card Alert',
    body: 'We have sent you this alert because a transaction of SGD 40.00 was charged to your card ending 1234 at SAMPLE SHOP on 15 Jan 2026.',
  });

  expect(res.direction).toBe('expense');
  expect(res.amount).toBe(40);
  expect(res.currency).toBe('SGD');
  expect(res.payee).toBe('Sample Shop');
});

test('handles initials with periods in sender names and trailing "for <memo>" clauses', () => {
  const initialSender = extractTransaction({
    sender: 'DBS PayLah!',
    subject: 'DBS PayLah!',
    body: 'PayLah alert. J.R. Tan has sent you S$25.50.',
  });
  expect(initialSender.direction).toBe('income');
  expect(initialSender.amount).toBe(25.5);
  expect(initialSender.payee).toBe('J.R. Tan');

  const withMemo = extractTransaction({
    sender: 'DBS PayLah!',
    subject: 'DBS PayLah!',
    body: 'You paid S$12.40 to Kopi Stall for lunch.',
  });
  expect(withMemo.direction).toBe('expense');
  expect(withMemo.amount).toBe(12.4);
  expect(withMemo.payee).toBe('Kopi Stall');

  const incomingMemo = extractTransaction({
    sender: 'DBS PayLah!',
    subject: 'DBS PayLah!',
    body: 'You received S$18.00 from Sam for dinner.',
  });
  expect(incomingMemo.direction).toBe('income');
  expect(incomingMemo.amount).toBe(18);
  expect(incomingMemo.payee).toBe('Sam');
});
