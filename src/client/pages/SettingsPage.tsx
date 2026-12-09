import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ChevronRight, FlaskConical, Landmark, LogOut, Plane, Wallet } from 'lucide-react';
import type { ActualAccount, ActualBudget, Appearance, ExperimentalFeatures } from '@shared/types';
import { version } from '../../../package.json';
import { apiFetch } from '../lib/api';
import { AppearanceSection } from '../components/AppearanceSection';
import { NotificationsSection } from '../components/NotificationsSection';
import { EmailImportSection } from '../components/settings/EmailImportSection';
import { SecuritySection } from '../components/settings/SecuritySection';
import { SettingsCard, SettingsGroup } from '../components/settings/SettingsUI';
import { Button } from '@client/components/ui/button';
import { Label } from '@client/components/ui/label';
import { Select } from '@client/components/ui/select';
import { Switch, SwitchThumb } from '@client/components/ui/switch';
import { Alert } from '@client/components/ui/alert';
import { Card } from '@client/components/ui/card';

interface SettingsPageProps {
  budgets: ActualBudget[];
  accounts: ActualAccount[];
  webAuthnSupportedOrigin: boolean;
  appearance: Appearance;
  experimental: ExperimentalFeatures;
  onAppearanceChange: (next: Appearance) => void;
  onExperimentalChange: (patch: Partial<ExperimentalFeatures>) => void;
  onOpenAccounts: () => void;
  onOpenMiles: () => void;
  onSettingsUpdated: () => void;
  onLoggedOut: () => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

const CURRENCIES = ['SGD', 'USD', 'EUR', 'GBP', 'AUD', 'MYR', 'HKD', 'JPY'];

export function SettingsPage({
  budgets,
  accounts,
  webAuthnSupportedOrigin,
  appearance,
  experimental,
  onAppearanceChange,
  onExperimentalChange,
  onOpenAccounts,
  onOpenMiles,
  onSettingsUpdated,
  onLoggedOut,
  onToast,
}: SettingsPageProps) {
  const [baseCurrency, setBaseCurrency] = useState('SGD');
  const [budgetSyncId, setBudgetSyncId] = useState('');
  const [pendingBudget, setPendingBudget] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const s = await apiFetch<{ baseCurrency: string; budgetSyncId: string }>('/api/settings');
      setBaseCurrency(s.baseCurrency);
      setBudgetSyncId(s.budgetSyncId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load settings', 'error');
    }
  }, [onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(body: Record<string, unknown>, success: string) {
    setSaving(true);
    try {
      await apiFetch('/api/settings', { method: 'PATCH', body: JSON.stringify(body) });
      onToast(success);
      onSettingsUpdated();
      return true;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save', 'error');
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function switchBudget() {
    if (!pendingBudget) return;
    const name = budgets.find((b) => b.groupId === pendingBudget)?.name || 'that budget';
    if (await save({ budgetSyncId: pendingBudget }, `Switched to ${name}`)) setBudgetSyncId(pendingBudget);
    setPendingBudget(null);
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
      onLoggedOut();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to sign out', 'error');
    }
  }

  const shownBudget = pendingBudget ?? budgetSyncId;

  return (
    <div className="flex flex-col gap-8">
      <SettingsGroup title="General">
        <AppearanceSection appearance={appearance} onChange={onAppearanceChange} />

        <SettingsCard icon={<Wallet className="h-[18px] w-[18px]" />} title="Budget">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="base-currency" className="text-label" style={{ color: 'var(--text-secondary)' }}>
                Base currency
              </Label>
              <Select
                id="base-currency"
                value={baseCurrency}
                disabled={saving}
                options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                onValueChange={async (v) => {
                  const previous = baseCurrency;
                  setBaseCurrency(v);
                  if (!await save({ baseCurrency: v }, `Base currency set to ${v}`)) setBaseCurrency(previous);
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="active-budget" className="text-label" style={{ color: 'var(--text-secondary)' }}>
                Actual budget
              </Label>
              <Select
                id="active-budget"
                value={shownBudget}
                disabled={saving}
                options={budgets.map((b) => ({ value: b.groupId, label: b.name }))}
                onValueChange={(v) => setPendingBudget(v === budgetSyncId ? null : v)}
              />
            </div>
          </div>
          {pendingBudget && (
            <Alert variant="warning" className="flex flex-col gap-3 rounded-2xl p-3.5">
              <p className="flex gap-2 text-caption leading-relaxed">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Kopi will show <strong>{budgets.find((b) => b.groupId === pendingBudget)?.name}</strong> everywhere. Linked cards, Home account
                  choices and payee rules belong to the current budget, so emails will ask for accounts again.
                </span>
              </p>
              <div className="flex gap-2">
                <Button type="button" onClick={() => setPendingBudget(null)} variant="secondary" className="h-10 flex-1 rounded-xl text-label">
                  Keep current
                </Button>
                <Button type="button" disabled={saving} onClick={() => void switchBudget()} variant="default" className="h-10 flex-1 rounded-xl text-label">
                  Switch budget
                </Button>
              </div>
            </Alert>
          )}
        </SettingsCard>

        <Card asChild>
          <Button type="button" onClick={onOpenAccounts} className="press flex w-full items-center gap-3 rounded-3xl p-5 text-left">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
              <Landmark className="h-[18px] w-[18px]" />
            </span>
            <span className="flex flex-1 flex-col">
              <span className="text-heading">Accounts</span>
              <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                Add, group, close or reopen accounts, link cards, and choose what shows on Home
              </span>
            </span>
            <ChevronRight className="h-5 w-5" style={{ color: 'var(--text-muted)' }} />
          </Button>
        </Card>
      </SettingsGroup>

      <SettingsGroup title="Connections">
        <NotificationsSection onToast={onToast} />
        <EmailImportSection accounts={accounts} onOpenAccounts={onOpenAccounts} onToast={onToast} />
      </SettingsGroup>

      <SettingsGroup title="Security">
        <SecuritySection webAuthnSupportedOrigin={webAuthnSupportedOrigin} onToast={onToast} />
      </SettingsGroup>

      <SettingsGroup title="Experimental">
        <SettingsCard
          icon={<FlaskConical className="h-[18px] w-[18px]" />}
          title="Early features"
          description="Try work-in-progress features before they become part of Kopi. Turning a feature off hides it without deleting saved data."
        >
          <div className="flex flex-col border-t pt-1" style={{ borderColor: 'var(--border-subtle)' }}>
            <Switch
              checked={experimental.milesTracker}
              onCheckedChange={(milesTracker) => onExperimentalChange({ milesTracker })}
              className="flex min-h-[64px] items-center justify-between gap-3 py-2 text-left"
            >
              <span className="flex flex-col">
                <span className="text-body font-semibold">Miles tracker</span>
                <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                  Manually track KrisFlyer miles and bank reward points with balance check-ins, transfers, and redemptions
                </span>
              </span>
              <SwitchThumb className="shrink-0" />
            </Switch>
            {experimental.milesTracker && (
              <Button
                type="button"
                onClick={onOpenMiles}
                className="flex min-h-[48px] items-center justify-between gap-2 border-t text-left text-body font-semibold"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-text)' }}
              >
                <span className="inline-flex items-center gap-2">
                  <Plane className="h-4 w-4" />
                  Open Miles
                </span>
                <ChevronRight className="h-4 w-4" />
              </Button>
            )}
          </div>
        </SettingsCard>
      </SettingsGroup>

      <Button
        type="button"
        onClick={() => void handleLogout()}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-body font-bold transition hover:opacity-90"
        style={{ backgroundColor: 'var(--negative-soft)', color: 'var(--negative)' }}
      >
        <LogOut className="h-4 w-4" />
        Sign out
      </Button>

      <p className="text-center text-caption text-muted-foreground">Kopi v{version}</p>
    </div>
  );
}
