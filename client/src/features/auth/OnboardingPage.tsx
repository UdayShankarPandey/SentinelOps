import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, AlertCircle } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/apiClient';
import { useAuth } from '../../app/AuthContext';
import { useOrg } from '../../app/OrgContext';
import { FormField } from '../../components/forms/FormField';

export function OnboardingPage() {
  const { refreshProfile, organizations } = useAuth();
  const { switchOrg } = useOrg();
  const navigate = useNavigate();
  const [name, setName] = React.useState('');
  const [slug, setSlug] = React.useState('');
  const [isDemo, setIsDemo] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ id: string }>('/organizations', {
        method: 'POST',
        body: {
          name: name.trim(),
          ...(slug.trim() ? { slug: slug.trim().toLowerCase() } : {}),
          isDemo,
        },
        skipOrgHeader: true,
      });
      await refreshProfile();
      switchOrg(res.data.id);
      navigate('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create organization.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/15 text-accent">
            <Building2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-semibold text-ink">Create an organization</h1>
          <p className="text-xs text-ink-secondary">
            Every service, alert rule, incident, and audit log is strictly isolated per organization.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="panel p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          <FormField label="Organization Name" htmlFor="org-name" required>
            <input
              id="org-name"
              type="text"
              className="input"
              placeholder="Northstar Platform Team"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </FormField>

          <FormField
            label="URL Slug (optional)"
            htmlFor="org-slug"
            hint="Lowercase letters, numbers, and hyphens only."
          >
            <input
              id="org-slug"
              type="text"
              className="input font-mono"
              placeholder="northstar-platform"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
            />
          </FormField>

          <label className="flex items-start gap-2 text-xs text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 rounded border-border-strong bg-canvas"
              checked={isDemo}
              onChange={(e) => setIsDemo(e.target.checked)}
            />
            <span>
              Mark as simulated demo workspace (displays clear simulated data banner and labels).
            </span>
          </label>

          <div className="flex gap-2">
            {organizations.length > 0 && (
              <button
                type="button"
                onClick={() => navigate('/')}
                className="btn-secondary flex-1"
              >
                Back
              </button>
            )}
            <button type="submit" disabled={submitting || name.trim().length < 2} className="btn-primary flex-1">
              {submitting ? 'Creating...' : 'Create organization'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
