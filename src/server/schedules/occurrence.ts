import type { ActualSchedule, ActualTransaction } from '../../shared/types';

const IMPORT_PREFIX = 'kopi:bill:';

export function scheduleImportId(scheduleId: string, date: string): string {
  return IMPORT_PREFIX + encodeURIComponent(scheduleId) + ':' + date;
}

export function parseScheduleImportId(importedId?: string | null): { scheduleId: string; occurrenceDate: string } | null {
  if (!importedId || !importedId.startsWith(IMPORT_PREFIX)) return null;
  const rest = importedId.slice(IMPORT_PREFIX.length);
  const sep = rest.lastIndexOf(':');
  if (sep <= 0) return null;
  const occurrenceDate = rest.slice(sep + 1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(occurrenceDate)) return null;
  try {
    return { scheduleId: decodeURIComponent(rest.slice(0, sep)), occurrenceDate };
  } catch {
    return null;
  }
}

export function postedScheduleId(tx: ActualTransaction, schedules: ActualSchedule[]): string | undefined {
  const parsedImport = parseScheduleImportId(tx.imported_id);
  const ownPost = parsedImport ? schedules.find((schedule) => schedule.id === parsedImport.scheduleId) : undefined;
  if (tx.schedule || ownPost) return tx.schedule || ownPost?.id;
  const legacyPosts = schedules.filter((schedule) =>
    schedule.account === tx.account &&
    (!schedule.payee || schedule.payee === tx.payee) &&
    tx.notes === 'Posted from schedule: ' + (schedule.name || schedule.id),
  );
  return legacyPosts.length === 1 ? legacyPosts[0].id : undefined;
}
