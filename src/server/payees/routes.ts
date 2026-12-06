import { Hono } from 'hono';
import { z } from 'zod';
import { requireApiKeyOrSession } from '../auth/service';
import * as actual from '../actual/client';
import { linkImportedPayee } from '../actual/payeeRules';
import { previewPayeeHistory } from './history';

export const payeeRoutes = new Hono();

const linkSchema = z.object({
  raw: z.string().trim().min(1).max(120),
  targetPayeeId: z.string().trim().min(1).optional(),
  targetName: z.string().trim().min(1).max(120).optional(),
  match: z.enum(['exact', 'contains']).default('exact'),
  containsText: z.string().trim().min(2).max(120).optional(),
  historyToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  // Older cached clients must refresh before requesting the former whole-payee merge.
  mergePayeeId: z.string().optional(),
})
  .refine((d) => d.targetPayeeId || d.targetName, { message: 'Choose the payee to rename to' })
  .refine((d) => d.match !== 'contains' || Boolean(d.containsText), { message: 'Enter at least 2 characters to match on' })
  .refine((d) => !d.mergePayeeId, { message: 'Refresh Kopi to review matching previous transactions before saving.' });

payeeRoutes.post('/link/preview', requireApiKeyOrSession(['budget:read', 'budget:write']), async (c) => {
  const parsed = linkSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Invalid request' }, 400);
  const d = parsed.data;
  const payees = await actual.getPayees();
  const target = d.targetPayeeId
    ? payees.find((p) => p.id === d.targetPayeeId && !p.transfer_acct)
    : payees.find((p) => !p.transfer_acct && p.name.toLowerCase() === d.targetName!.toLowerCase());
  if (d.targetPayeeId && !target) return c.json({ error: 'Choose an existing payee' }, 400);
  return c.json(await previewPayeeHistory({ raw: d.raw, match: d.match, ...(d.match === 'contains' ? { containsText: d.containsText } : {}) }, target?.id));
});

/** Save the future-import rule, then optionally update only the reviewed matching transactions. */
payeeRoutes.post('/link', requireApiKeyOrSession('budget:write'), async (c) => {
  const parsed = linkSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Invalid request' }, 400);
  const d = parsed.data;

  const payees = await actual.getPayees();
  const target = d.targetPayeeId
    ? payees.find((p) => p.id === d.targetPayeeId && !p.transfer_acct)
    : payees.find((p) => !p.transfer_acct && p.name.toLowerCase() === d.targetName!.toLowerCase());
  if (d.targetPayeeId && !target) return c.json({ error: 'Choose an existing payee' }, 400);
  const criteria = { raw: d.raw, match: d.match, ...(d.match === 'contains' ? { containsText: d.containsText } : {}) };
  const history = d.historyToken ? await previewPayeeHistory(criteria, target?.id) : null;
  if (history && history.token !== d.historyToken) {
    return c.json({ error: 'The matching transactions changed. Review the refreshed list and save again.' }, 409);
  }

  const targetPayeeId = target?.id || (await actual.ensurePayeeByName(d.targetName!));
  const rule = await linkImportedPayee({ raw: d.raw, targetPayeeId, match: d.match, containsText: d.containsText });
  let updatedCount = 0;
  try {
    for (const tx of history?.transactions || []) {
      await actual.updateTransaction(tx.id, { payee: targetPayeeId });
      updatedCount++;
    }
  } catch {
    return c.json({ error: `The rule was saved, but only ${updatedCount} previous ${updatedCount === 1 ? 'transaction was' : 'transactions were'} confirmed updated. Review the refreshed list to finish the remaining updates.` }, 502);
  }
  return c.json({ ok: true, targetPayeeId, targetName: target?.name ?? d.targetName, ...rule, merged: false, updatedCount });
});
