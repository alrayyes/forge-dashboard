// A commit subject cut around its `#12`s, so a Main branches row can link each
// to the item in the branch's own repository (#6150). `owner/repo#12` names
// another repository, so it stays text, as does `#1a2b3c` or `&#39;`.

export type SubjectPart = { text: string; number?: number };

const REF = /(?<![\w&#-])#([1-9]\d*)(?!\w)/g;

export function splitRefs(subject: string): SubjectPart[] {
  const parts: SubjectPart[] = [];
  let from = 0;
  for (const found of subject.matchAll(REF)) {
    if (found.index > from)
      parts.push({ text: subject.slice(from, found.index) });
    parts.push({ text: found[0], number: Number(found[1]) });
    from = found.index + found[0].length;
  }
  if (from < subject.length) parts.push({ text: subject.slice(from) });
  return parts;
}
