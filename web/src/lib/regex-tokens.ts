// Splits an RE2 pattern into display tokens so the Ignored issue titles list
// can colour its structure (#4852). It only classifies characters; it never
// matches and never validates, so an invalid pattern still comes back whole.
// The server owns validation. Joining the tokens' text always gives the exact
// input, so copying and accessible names are unchanged.

type RegexTokenKind =
  | 'anchor'
  | 'escape'
  | 'group'
  | 'class'
  | 'quantifier'
  | 'literal';

export interface RegexToken {
  kind: RegexTokenKind;
  text: string;
}

// \A \z \b \B match a position, so they read as anchors, not escapes.
const ANCHOR_ESCAPES = new Set(['A', 'z', 'b', 'B']);
const GROUP_OPEN = /^\(\?(?:P?<[A-Za-z0-9_]*>|[imsU-]*[:)]?)/;
const REPEAT = /^\{\d+(?:,\d*)?\}\??/;
const SIMPLE_REPEAT = /^[*+?]\??/;
const BRACED_ESCAPE = /^[xpP]\{[^}]*\}/;

// Length of the escape starting at s[0] === '\\', or 0 when it is a lone
// trailing backslash.
function escapeLength(s: string): number {
  if (s.length < 2) return 0;
  const braced = BRACED_ESCAPE.exec(s.slice(1));
  if (braced) return 1 + braced[0].length;
  if (s[1] === 'x' && /^[0-9A-Fa-f]{2}$/.test(s.slice(2, 4))) return 4;
  if ((s[1] === 'p' || s[1] === 'P') && s.length > 2) return 3;
  return 1 + String.fromCodePoint(s.codePointAt(1) ?? 0).length;
}

// Length of the class starting at s[0] === '[', or 0 when it never closes.
function classLength(s: string): number {
  let i = 1;
  if (s[i] === '^') i++;
  if (s[i] === ']') i++;
  while (i < s.length) {
    if (s[i] === '\\') i += 2;
    else if (s[i] === '[' && s[i + 1] === ':') {
      const end = s.indexOf(':]', i + 2);
      i = end < 0 ? i + 1 : end + 2;
    } else if (s[i] === ']') return i + 1;
    else i++;
  }
  return 0;
}

// Each of these reads the token at the head of `rest`. One that cannot be read
// takes the whole of `rest` as literal text, which ends the walk.
function escapeToken(rest: string): RegexToken {
  const n = escapeLength(rest);
  if (n === 0) return { kind: 'literal', text: rest };
  const kind = ANCHOR_ESCAPES.has(rest[1]) ? 'anchor' : 'escape';
  return { kind, text: rest.slice(0, n) };
}

function classToken(rest: string): RegexToken {
  const n = classLength(rest);
  if (n === 0) return { kind: 'literal', text: rest };
  return { kind: 'class', text: rest.slice(0, n) };
}

// A repeat, or else one character of literal text.
function plainToken(rest: string): RegexToken {
  const repeat = SIMPLE_REPEAT.exec(rest) ?? REPEAT.exec(rest);
  if (repeat) return { kind: 'quantifier', text: repeat[0] };
  return {
    kind: 'literal',
    text: String.fromCodePoint(rest.codePointAt(0) ?? 0),
  };
}

function nextToken(rest: string): RegexToken {
  switch (rest[0]) {
    case '\\':
      return escapeToken(rest);
    case '[':
      return classToken(rest);
    case '^':
    case '$':
      return { kind: 'anchor', text: rest[0] };
    case '(':
      return { kind: 'group', text: GROUP_OPEN.exec(rest)?.[0] ?? '(' };
    case ')':
    case '|':
      return { kind: 'group', text: rest[0] };
    case '.':
      return { kind: 'class', text: '.' };
    default:
      return plainToken(rest);
  }
}

export function tokenizeRegex(pattern: string): RegexToken[] {
  const tokens: RegexToken[] = [];
  let i = 0;
  while (i < pattern.length) {
    const token = nextToken(pattern.slice(i));
    i += token.text.length;
    const last = tokens[tokens.length - 1];
    if (token.kind === 'literal' && last?.kind === 'literal')
      last.text += token.text;
    else tokens.push(token);
  }
  return tokens;
}
