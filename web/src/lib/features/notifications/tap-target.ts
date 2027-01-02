import { isKnownForge } from '../../data/forges';

/** The dialog a tapped notification asked for, and the repository it is of. */
export type TapTarget = {
  open: 'alerts' | 'pipeline';
  forge: string;
  fullName: string;
};

/**
 * Reads `?open=alerts|pipeline&repo=forge:owner/name`, the address a
 * notification about a security alert or a held run opens. Anything else asks
 * for nothing.
 */
export function parseTapTarget(search: string): TapTarget | null {
  const params = new URLSearchParams(search);
  const open = params.get('open');
  if (open !== 'alerts' && open !== 'pipeline') return null;
  const [forge, ...rest] = (params.get('repo') ?? '').split(':');
  const fullName = rest.join(':');
  if (!isKnownForge(forge) || !fullName) return null;
  return { open, forge, fullName };
}

/** The line of Needs you a tapped mention or assignment asked for. */
export type NoticeTarget = {
  forge: string;
  fullName: string;
  number: number;
};

/**
 * Reads `?line=kind:forge:owner/name:item`, the line of Needs you a tapped
 * runner, mirror or deployment notification asked for, or nothing.
 */
export function parseLineTarget(search: string): { line: string } | null {
  const line = new URLSearchParams(search).get('line') ?? '';
  const [, forge = ''] =
    /^(?:runner|mirror|deployment):([^:]*):[^:]+:.+$/.exec(line) ?? [];
  return isKnownForge(forge) ? { line } : null;
}

/** Reads `?access=<id>`, the access change a notice asked for, or nothing. */
export function parseAccessTarget(search: string): { accessId: string } | null {
  const accessId = new URLSearchParams(search).get('access');
  return accessId ? { accessId } : null;
}

/** Reads `?notice=forge:owner/name#number`, or nothing. */
export function parseNoticeTarget(search: string): NoticeTarget | null {
  const ref = new URLSearchParams(search).get('notice') ?? '';
  const [, forge = '', fullName = '', number] =
    /^([^:]*):(.+)#(\d+)$/.exec(ref) ?? [];
  if (!isKnownForge(forge) || !fullName) return null;
  return { forge, fullName, number: Number(number) };
}

/**
 * Where an address that asks for a line of Needs you belongs. A push delivered
 * before the lines had a page of their own asks `/` for one.
 */
export function movedTapAddress(search: string): string | null {
  const asked =
    parseNoticeTarget(search) ??
    parseLineTarget(search) ??
    parseAccessTarget(search);
  return asked ? `/needs-you.html${search}` : null;
}
