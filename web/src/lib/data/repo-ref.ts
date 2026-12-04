// What a repo group header needs of a repo, and how a repo is told apart: by
// forge plus full name. Lives in data/ because the dashboard store and the rows
// feature use it too (#5182).

import type { Retyped, Schema } from './api.js';

// The slice of /api/v1/dashboard's repos[] that a repo group header needs.
export type RepoRef = Pick<
  Schema<'RepoStatus'>,
  'fullName' | 'url' | 'logoUrl' | 'hasWebhook'
> &
  Retyped<'RepoStatus', { forge: string }>;

export type RepoSyncStatus = 'Webhook' | 'Polling';

// A repo is identified by forge plus full name: the same owner/name can
// exist on both forges.
export function repoKey(forge: string, fullName: string): string {
  return `${forge}:${fullName}`;
}

// The instance host a repo lives on, read from its web URL (#679).
// Forgejo's comes from the forge's own response and GitHub's is always
// github.com, so no API field is needed. Empty when the URL is missing or
// not absolute, so the caller can omit the chip rather than guess.
export function hostFromUrl(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

// "Webhook" once a signature-verified delivery has been recorded for the
// repo, "Polling" otherwise: the dashboard's periodic refresh is what keeps
// it current until then. The text carries the meaning, colour only adds to
// it.
export function repoSyncStatus(
  repo: Pick<RepoRef, 'hasWebhook'>,
): RepoSyncStatus {
  return repo.hasWebhook ? 'Webhook' : 'Polling';
}
