import { describe, expect, test } from 'bun:test';
import { splitRefs } from './commit-refs';

const numbers = (s: string) => splitRefs(s).flatMap((p) => p.number ?? []);

describe('splitRefs', () => {
  test('cuts a subject around each number, losing nothing', () => {
    expect(splitRefs('fix: a change (#12), closes #7')).toEqual([
      { text: 'fix: a change (' },
      { text: '#12', number: 12 },
      { text: '), closes ' },
      { text: '#7', number: 7 },
    ]);
  });

  test('a subject without a number is one piece', () => {
    expect(splitRefs('fix: a change')).toEqual([{ text: 'fix: a change' }]);
  });

  test("leaves another repository's number as text", () => {
    expect(numbers('bump other/repo#5 and dash-ed/re.po#6')).toEqual([]);
  });

  test('leaves what only looks like a number', () => {
    expect(numbers('colour #1a2b3c, &#39; x#4 #0 ##8 #9_a')).toEqual([]);
  });

  test('reads a number at the start and after a slash in prose', () => {
    expect(numbers('#1: #2/#3')).toEqual([1, 2, 3]);
  });
});
