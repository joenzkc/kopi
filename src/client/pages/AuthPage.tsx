import React, { useState } from 'react';
import { Fingerprint, Lock, ShieldCheck } from 'lucide-react';
import { startAuthentication } from '@simplewebauthn/browser';
import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { apiFetch } from '../lib/api';
import { Alert } from '@client/components/ui/alert';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Card } from '@client/components/ui/card';
import { Separator } from '@client/components/ui/separator';

interface AuthPageProps {
  needsSetup: boolean;
  hasPasskeys: boolean;
  onAuthenticated: () => void;
}

export function AuthPage({ needsSetup, hasPasskeys, onAuthenticated }: AuthPageProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<'username' | 'password' | 'confirm' | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInvalidField(null);
    if (!username.trim()) {
      setInvalidField('username');
      setError('Enter your username');
      return;
    }
    if (!password) {
      setInvalidField('password');
      setError('Enter your password');
      return;
    }
    if (needsSetup && password.length < 8) {
      setInvalidField('password');
      setError('Password must be at least 8 characters');
      return;
    }
    if (needsSetup && password !== confirmPassword) {
      setInvalidField('confirm');
      setError('Passwords do not match');
      return;
    }
    setLoading(true);
    try {
      await apiFetch(needsSetup ? '/api/auth/setup' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  async function handlePasskeyLogin() {
    setError(null);
    setLoading(true);
    try {
      const { challengeId, options } = await apiFetch<{
        challengeId: string;
        options: PublicKeyCredentialRequestOptionsJSON;
      }>('/api/auth/passkey/login/options', { method: 'POST' });

      const response = await startAuthentication({ optionsJSON: options });
      await apiFetch('/api/auth/passkey/login/verify', {
        method: 'POST',
        body: JSON.stringify({ challengeId, response }),
      });
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Passkey sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="flex min-h-dvh flex-col items-center justify-center px-5 py-10"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      <div className="w-full max-w-sm">
        <div className="mb-7 text-center">
          <img
            src="/icon.svg"
            alt=""
            className="mx-auto mb-4 h-12 w-12 rounded-2xl shadow-sm"
          />
          <h1 className="text-title" style={{ color: 'var(--text-primary)' }}>
            kopi
          </h1>
          {needsSetup && (
            <p className="mt-1 text-body" style={{ color: 'var(--text-secondary)' }}>
              Set up your personal owner account to get started.
            </p>
          )}
        </div>

        <Card className="rounded-2xl p-6">
          {!needsSetup && hasPasskeys && (
            <>
              <Button
                type="button"
                disabled={loading}
                onClick={handlePasskeyLogin}
                variant="default"
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 text-body disabled:opacity-50"
              >
                <Fingerprint className="h-4 w-4" />
                Sign in with passkey
              </Button>
              <div className="my-5 flex items-center gap-3">
                <Separator className="flex-1" />
                <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                  or use password
                </span>
                <Separator className="flex-1" />
              </div>
            </>
          )}

          <form noValidate onSubmit={handleSubmit}>
            <fieldset disabled={loading} className="space-y-4">
              <div>
                <Label htmlFor="auth-username" className="mb-1.5 block text-label" style={{ color: 'var(--text-secondary)' }}>
                  Username
                </Label>
                <Input
                  id="auth-username"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (invalidField === 'username') setInvalidField(null);
                  }}
                  aria-invalid={invalidField === 'username' || undefined}
                />
              </div>

              <div>
                <Label htmlFor="auth-password" className="mb-1.5 block text-label" style={{ color: 'var(--text-secondary)' }}>
                  Password
                </Label>
                <Input
                  id="auth-password"
                  type="password"
                  autoComplete={needsSetup ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (invalidField === 'password') setInvalidField(null);
                  }}
                  placeholder={needsSetup ? 'At least 8 characters' : undefined}
                  aria-invalid={invalidField === 'password' || undefined}
                />
              </div>

              {needsSetup && (
                <div>
                  <Label htmlFor="auth-confirm-password" className="mb-1.5 block text-label" style={{ color: 'var(--text-secondary)' }}>
                    Confirm password
                  </Label>
                  <Input
                    id="auth-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (invalidField === 'confirm') setInvalidField(null);
                    }}
                    placeholder="Repeat password"
                    aria-invalid={invalidField === 'confirm' || undefined}
                  />
                </div>
              )}

              {error && (
                <Alert variant="destructive-banner" className="text-caption">
                  {error}
                </Alert>
              )}

              <Button
                type="submit"
                disabled={loading}
                variant="default"
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 text-body disabled:opacity-50"
              >
                {needsSetup ? <ShieldCheck className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                {loading ? 'Please wait…' : needsSetup ? 'Create owner account' : 'Sign in'}
              </Button>
            </fieldset>
          </form>
        </Card>

      </div>
    </div>
  );
}
