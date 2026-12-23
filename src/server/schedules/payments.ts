import type { ActualSchedule, ActualTransaction } from '../../shared/types';
import * as actual from '../actual/client';
import { localISODate } from '../dates';
import { parseScheduleImportId, postedScheduleId } from './occurrence';
import { getEarlyPostedDate } from './watcher';

/** Match the current occurrence, without changing Actual's recurrence or transactions. */
export function matchPaidScheduleTransactions(
  schedules: ActualSchedule[],
  transactions: ActualTransaction[],
  today: string,
): Map<string, ActualTransaction> {
  const active = schedules.filter((s) => !s.completed && s.account && s.next_date);
  const due = active.filter((s) => s.next_date! <= today);
  const paid = new Map<string, ActualTransaction>();
  const unlinked: ActualTransaction[] = [];
  for (const tx of transactions) {
    if (tx.date > today) continue;
    const parsedImport = parseScheduleImportId(tx.imported_id);
    if (parsedImport) {
      const exact = active.find((s) =>
        s.id === parsedImport.scheduleId &&
        s.account === tx.account &&
        s.next_date === parsedImport.occurrenceDate,
      );
      if (exact) {
        paid.set(exact.id, tx);
        continue;
      }
    }
    const scheduleId = postedScheduleId(tx, schedules);
    if (scheduleId) {
      const schedule = due.find((s) => s.id === scheduleId && s.account === tx.account && tx.date >= s.next_date!);
      if (schedule) paid.set(schedule.id, tx);
    } else {
      unlinked.push(tx);
    }
  }

  // Manual transfers/payments may have no schedule link. Require an exact signed amount,
  // account, payee ID and occurrence date. One payment must never clear two bills.
  const unmatched = due.filter((s) => !paid.has(s.id));
  for (const tx of unlinked) {
    if (tx.is_child || tx.is_parent || tx.subtransactions?.length) continue;
    const candidates = unmatched.filter((s) =>
      s.account === tx.account && s.payee && s.payee === tx.payee &&
      s.next_date === tx.date && (!s.amountOp || s.amountOp === 'is') &&
      typeof s.amount === 'number' && s.amount === tx.amount,
    );
    if (candidates.length === 1) paid.set(candidates[0].id, tx);
  }
  return paid;
}

export async function getPaidScheduleTransactions(schedules: ActualSchedule[]): Promise<Map<string, ActualTransaction>> {
  const today = localISODate();
  const sinceByAccount = new Map<string, string>();
  const extendSince = (account: string, date: string) => {
    const clamped = date > today ? today : date;
    const prev = sinceByAccount.get(account);
    if (!prev || clamped < prev) sinceByAccount.set(account, clamped);
  };
  for (const s of schedules) {
    if (s.completed || !s.account || !s.next_date) continue;
    if (s.next_date <= today) {
      extendSince(s.account, s.next_date);
    } else {
      const earlyPostedDate = getEarlyPostedDate(s.id, s.next_date);
      if (earlyPostedDate) extendSince(s.account, earlyPostedDate);
    }
  }
  const transactions = await Promise.all(Array.from(sinceByAccount, async ([account, since]) =>
    actual.getAccountTransactions(account, since, today),
  ));
  return matchPaidScheduleTransactions(schedules, transactions.flat(), today);
}
