// Which rows a list update brought and which it took away, by key.

export interface KeyChange {
  added: Set<string>;
  removed: Set<string>;
}

type Keyed = { forge: string; repo: string; number: number };

const keyOf = (i: Keyed) => `${i.forge}:${i.repo}#${i.number}`;

export function keyChange(before: Keyed[], after: Keyed[]): KeyChange {
  const was = new Set(before.map(keyOf));
  const now = new Set(after.map(keyOf));
  return {
    added: new Set([...now].filter((k) => !was.has(k))),
    removed: new Set([...was].filter((k) => !now.has(k))),
  };
}
