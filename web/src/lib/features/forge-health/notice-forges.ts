import { forgeLabelOf } from '../../forges';

// A forge the earlier-data notice names, and how old its oldest rows are.
export type NoticeForge = { label: string; staleSince?: string };

// What the notice is told about each forge kind it names. A kind can have more
// than one host, and the oldest rows on screen are the ones to be careful with.
export function noticeForges(
  kinds: readonly string[],
  health: readonly { forge: string; staleSince?: string }[],
): NoticeForge[] {
  return kinds.map((kind) => ({
    label: forgeLabelOf(kind),
    staleSince: health
      .filter((f) => f.forge === kind)
      .flatMap((f) => (f.staleSince ? [f.staleSince] : []))
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0],
  }));
}
