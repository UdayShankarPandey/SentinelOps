import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Shield, AlertCircle } from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { ApiError } from '../../lib/apiClient';
import { FormField } from '../../components/forms/FormField';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter both email and password.');
      return;
    }
    setSubmitting(true);
    try {
      const session = await login(email.trim(), password);
      navigate(session.organizations.length > 0 ? '/' : '/onboarding');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/15 text-accent">
            <Shield className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Sign in to SentinelOps</h1>
          <p className="text-xs text-ink-secondary">
            Multi-tenant Operations &amp; Incident Management Platform
          </p>
        </div>

        <form onSubmit={handleSubmit} className="panel p-6 space-y-4" noValidate>
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <FormField label="Work Email" htmlFor="login-email" required>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              className="input"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FormField>

          <FormField label="Password" htmlFor="login-password" required>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              className="input"
              placeholder="Enter password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>

          <button type="submit" disabled={submitting} className="btn-primary w-full py-2">
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        {import.meta.env.VITE_SHOW_DEMO_HINT === 'true' && (
          <div className="panel-elevated p-4 text-xs text-ink-secondary space-y-1.5">
            <p className="font-semibold text-ink">Local Demo Seed Accounts</p>
            <p className="text-ink-muted">
              If you ran the local demo seed, sign in using one of the seeded emails (e.g.{' '}
              <code className="font-mono text-ink">admin@acme.sentinelops.local</code>,{' '}
              <code className="font-mono text-ink">sre@acme.sentinelops.local</code>,{' '}
              <code className="font-mono text-ink">dev@acme.sentinelops.local</code>,{' '}
              <code className="font-mono text-ink">viewer@acme.sentinelops.local</code>) with the
              password configured in <code className="font-mono">SEED_DEMO_PASSWORD</code> (see
              README).
            </p>
          </div>
        )}

        <p className="text-center text-xs text-ink-secondary">
          New to SentinelOps?{' '}
          <Link to="/register" className="text-accent hover:underline font-medium">
            Create an account
          </Link>
        </p>
      </div>
    </div>
  );
}
