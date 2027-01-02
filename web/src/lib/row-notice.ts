// What a row's box says (#8934). The server sends each reason with a level, a
// title and a line; this only picks which of a row's reasons the box shows and
// words "the forge" with the forge's label. No DOM here.

import type { Schema } from './data/api.js';
import { forgeLabelOf } from './data/forges.js';
import type { PullRequestItem } from './data/wire.js';
import { isDropped, rowState } from './row-state.js';

export type NoticeLevel = 'info' | 'warning' | 'error';

export type RowNotice = {
  level: NoticeLevel;
  title: string;
  line: string;
  // A stopped row's own status, on a line of its own, or null.
  second: string | null;
  // The box says why the row is stopped, so it needs no Stopped pill.
  stop: boolean;
};

type Notice = Schema<'Notice'>;
type Status = PullRequestItem['status'];

const LEVELS: readonly string[] = ['info', 'warning', 'error'];

// "Blocked by the forge" is the block's own name, and stays as it is worded.
const THE_FORGE = /(?<!blocked by )\bthe forge\b/gi;

function word(text: string, forge: string): string {
  return text.replace(THE_FORGE, forgeLabelOf(forge));
}

function box(
  notice: Notice,
  forge: string,
  second: string | null,
  stop: boolean,
): RowNotice {
  return {
    level: LEVELS.includes(notice.level)
      ? (notice.level as NoticeLevel)
      : 'warning',
    title: word(notice.title, forge),
    line: word(notice.line, forge),
    second,
    stop,
  };
}

// The reason a stopped row is stopped, when the server has a short form of it:
// a queue's drop over the auto-merge, as the Stopped state reads them. A
// conflict is its own chip's to say.
export function stopNotice(item: PullRequestItem): Notice | null {
  const state = rowState(item);
  if (state.chip !== 'stopped') return null;
  const stop = isDropped(item) ? item.mergeQueuePlace : item.autoMerge;
  return stop?.notice ?? null;
}

// The status's words as a second line, unless they are the stop's own fact. An
// overdue merge's line already names what blocks it.
function secondLine(item: PullRequestItem, status: Status): string | null {
  const notice = status?.notice;
  const code = item.autoMerge?.code;
  if (!notice || status?.code === code) return null;
  if (!isDropped(item) && code === 'forge_has_not_merged') return null;
  return word(`${notice.title}. ${notice.line}`, item.forge);
}

function conflictNotice(
  item: PullRequestItem,
  unanswered: boolean,
): Notice | null {
  if (rowState(item).conflict !== 'unconfirmed') return null;
  const notice = item.conflictNotice;
  if (!notice) return null;
  return unanswered && notice.unansweredLine
    ? { ...notice, line: notice.unansweredLine }
    : notice;
}

// `status` is the one the row may show, and `unanswered` says its forge can't
// be asked, so an unconfirmed conflict is an earlier answer.
export function rowNotice(
  item: PullRequestItem,
  status: Status,
  unanswered: boolean,
): RowNotice | null {
  const stop = stopNotice(item);
  if (stop) return box(stop, item.forge, secondLine(item, status), true);

  const conflict = conflictNotice(item, unanswered);
  if (conflict) return box(conflict, item.forge, null, false);

  return status?.notice ? box(status.notice, item.forge, null, false) : null;
}
