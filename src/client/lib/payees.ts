import type { ActualPayee } from '@shared/types';

/** Normalized lookup key for deduplicating and comparing payee names. */
export function normalizePayeeName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Deduplicates non-transfer payees by trimmed case-insensitive name.
 * When Actual holds multiple records with the same name, prefers the one with a default/linked category
 * so category suggestions and React keys stay consistent.
 */
export function uniquePayees(payees: ActualPayee[]): ActualPayee[] {
  const byKey = new Map<string, ActualPayee>();
  for (const p of payees) {
    if (p.transfer_acct) continue;
    const trimmed = p.name.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, trimmed === p.name ? p : { ...p, name: trimmed });
      continue;
    }
    const existingScore = (existing.defaultCategoryId ? 2 : 0) + (existing.category ? 1 : 0);
    const nextScore = (p.defaultCategoryId ? 2 : 0) + (p.category ? 1 : 0);
    if (nextScore > existingScore) {
      byKey.set(key, trimmed === p.name ? p : { ...p, name: trimmed });
    }
  }
  return [...byKey.values()];
}

/**
 * Filters deduplicated payees by a search query, ordering exact matches first,
 * then prefix matches, word-boundary matches, and mid-word matches (alphabetical tiebreak).
 */
export function filterPayees(payees: ActualPayee[], query: string, limit?: number): ActualPayee[] {
  const deduped = uniquePayees(payees);
  const q = normalizePayeeName(query);
  const matches = q ? deduped.filter((p) => p.name.toLowerCase().includes(q)) : deduped;

  const rank = (name: string): number => {
    if (!q) return 0;
    const lower = name.toLowerCase();
    if (lower === q) return 0;
    if (lower.startsWith(q)) return 1;
    const idx = lower.indexOf(q);
    if (idx > 0 && /[\s\-_/(&]/.test(lower[idx - 1])) return 2;
    return 3;
  };

  const sorted = [...matches].sort((a, b) => {
    const diff = rank(a.name) - rank(b.name);
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return limit !== undefined ? sorted.slice(0, limit) : sorted;
}

export function hasExactPayee(payees: ActualPayee[], query: string): boolean {
  const q = normalizePayeeName(query);
  if (!q) return false;
  return payees.some((p) => !p.transfer_acct && normalizePayeeName(p.name) === q);
}
