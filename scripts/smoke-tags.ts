// Titles of the tests or describes in a spec's source that carry @smoke, as
// `{ tag: '@smoke' }` or `{ tag: ['@smoke', ...] }`.
const tagged =
  /test(?:\.describe)?\(\s*(['"`])((?:(?!\1).)+)\1,\s*\{\s*tag:\s*(?:'@smoke'|"@smoke"|\[[^\]]*['"]@smoke['"][^\]]*\])/g;

export function smokeTagged(source: string): string[] {
  return [...source.matchAll(tagged)].map((m) => m[2] as string);
}
