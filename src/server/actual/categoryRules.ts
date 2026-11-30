import * as actual from './client';
import type { ActualRule } from './client';
import type { ActualPayee } from '../../shared/types';

/** Only simple payee → category rules are defaults; leave richer user-authored rules alone. */
function categoryDefault(rule: ActualRule): { payeeId: string; categoryId: string } | null {
  if (rule.stage !== 'post' || rule.conditions.length !== 1 || rule.actions.length !== 1) return null;
  const condition = rule.conditions[0];
  const action = rule.actions[0];
  return condition.field === 'payee' && condition.op === 'is' && typeof condition.value === 'string'
    && action.field === 'category' && action.op === 'set' && typeof action.value === 'string'
    ? { payeeId: condition.value, categoryId: action.value } : null;
}

export async function rememberPayeeCategory(payeeName: string, categoryId: string): Promise<void> {
  const [categories, payees, rules] = await Promise.all([actual.getCategories(), actual.getPayees(), actual.getRules()]);
  if (!categories.some((category) => category.id === categoryId && !category.hidden)) throw new Error('Choose an available category before remembering it.');
  const payee = payees.find((p) => p.name.toLowerCase() === payeeName.trim().toLowerCase());
  if (payee?.transfer_acct) throw new Error('Category links cannot be saved for transfers.');
  const payeeId = payee?.id || await actual.ensurePayeeByName(payeeName);
  const existing = rules.find((rule) => categoryDefault(rule)?.payeeId === payeeId);
  if (existing && categoryDefault(existing)?.categoryId === categoryId) return;
  const actions = [{ field: 'category', op: 'set', value: categoryId, type: 'id' }];
  if (existing) await actual.updateRule({ ...existing, actions });
  else await actual.createRule({
    stage: 'post', conditionsOp: 'and',
    conditions: [{ field: 'payee', op: 'is', value: payeeId, type: 'id' }], actions,
  });
}

export async function withCategoryDefaults(payees: ActualPayee[]): Promise<ActualPayee[]> {
  const [rules, categories] = await Promise.all([actual.getRules(), actual.getCategories()]);
  const available = new Set(categories.filter((category) => !category.hidden).map((category) => category.id));
  const defaults = new Map<string, string>();
  for (const rule of rules) {
    const value = categoryDefault(rule);
    if (value && available.has(value.categoryId) && !defaults.has(value.payeeId)) defaults.set(value.payeeId, value.categoryId);
  }
  return payees.map((payee) => ({
    ...payee,
    category: defaults.get(payee.id) || (payee.category && available.has(payee.category) ? payee.category : null),
    defaultCategoryId: defaults.get(payee.id) || null,
  }));
}
