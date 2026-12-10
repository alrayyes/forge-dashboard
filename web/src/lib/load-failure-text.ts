// The plain text the Copy beside a failed load's Retry puts on the clipboard:
// the error line and what the page asked for, enough to paste into a ticket or
// a chat. It holds no token, no instance address and nothing of the sign-in or
// the session; a caller passes only the facts below.

export type LoadFailure = {
  // The line the panel shows.
  error: string;
  // The forge's neutral display name, as the page already shows it.
  forge?: string;
  repository?: string;
  branch?: string;
  pullRequest?: number;
  // The release the page runs, when the footer has learned it.
  version?: string;
};

// A forge's own message can quote the address it was reached at.
const ADDRESS = /https?:\/\/\S+/gi;

export function loadFailureText(f: LoadFailure): string {
  const lines = [f.error.replace(ADDRESS, '[address]')];
  if (f.forge) lines.push(`Forge: ${f.forge}`);
  if (f.repository) lines.push(`Repository: ${f.repository}`);
  if (f.branch) lines.push(`Branch: ${f.branch}`);
  if (f.pullRequest !== undefined)
    lines.push(`Pull request: #${f.pullRequest}`);
  if (f.version) lines.push(`App version: ${f.version}`);
  return lines.join('\n');
}
