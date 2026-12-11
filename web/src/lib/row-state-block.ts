// The row's state as Copy puts it beside a failed action, so a bug report
// shows what the dashboard knew when it failed. Every field is named here: the
// row is never spread, so a title, body, avatar, URL, comment or token the
// row carries can't reach the clipboard.

const COUNT_KEYS = [
  'passed',
  'running',
  'waiting',
  'failed',
  'skipped',
  'unknown',
] as const;

// The parts of a row this block reads. Looser than the wire type on purpose:
// issues and branches have no pull request state to name.
export type RowStateSource = {
  forge: string;
  repo: string;
  number?: number;
  headSha?: string;
  mergeStatus?: string;
  conflictConfirmed?: boolean;
  behind?: boolean;
  status?: { code?: string } | null;
  autoMergeEnabled?: boolean | null;
  autoMerge?: { state?: string; code?: string } | null;
  checks?: Partial<Record<(typeof COUNT_KEYS)[number], number>>;
  allowedActions?: {
    action: string;
    primary?: boolean;
    blocked?: { code?: string };
  }[];
};

export type RowStateBlock = Record<string, unknown>;

function counts(checks: NonNullable<RowStateSource['checks']>) {
  const out: Record<string, number> = {};
  for (const key of COUNT_KEYS)
    if (typeof checks[key] === 'number') out[key] = checks[key];
  return out;
}

function autoMergeBlock(row: RowStateSource): Record<string, unknown> | null {
  if (row.autoMergeEnabled == null && !row.autoMerge) return null;
  const autoMerge: Record<string, unknown> = {};
  if (row.autoMergeEnabled != null) autoMerge.enabled = row.autoMergeEnabled;
  if (row.autoMerge?.state) autoMerge.state = row.autoMerge.state;
  if (row.autoMerge?.code) autoMerge.code = row.autoMerge.code;
  return autoMerge;
}

export function rowStateBlock(
  row: RowStateSource,
  version: string | undefined,
): RowStateBlock {
  const block: RowStateBlock = {
    forge: row.forge,
    repo: row.repo,
  };
  if (row.number !== undefined) block.number = row.number;
  if (row.headSha) block.headSha = row.headSha;
  if (row.mergeStatus !== undefined) block.mergeStatus = row.mergeStatus;
  if (row.conflictConfirmed !== undefined)
    block.conflictConfirmed = row.conflictConfirmed;
  if (row.status?.code) block.status = { code: row.status.code };
  const autoMerge = autoMergeBlock(row);
  if (autoMerge) block.autoMerge = autoMerge;
  if (row.checks) block.checks = counts(row.checks);
  if (row.behind !== undefined) block.behind = row.behind;
  if (row.allowedActions)
    block.allowedActions = row.allowedActions.map((a) => ({
      action: a.action,
      ...(a.primary ? { primary: true } : {}),
      ...(a.blocked?.code ? { blockedCode: a.blocked.code } : {}),
    }));
  if (version) block.version = version;
  return block;
}
