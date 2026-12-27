import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resetForgeCapabilities } from '../../forges.js';
import { teachShippedForges } from '../../forges-fixture.js';
import {
  parseAccessTarget,
  parseNoticeTarget,
  parseTapTarget,
} from './tap-target.js';

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

describe('parseTapTarget', () => {
  test('reads the dialog a tapped notification asked for', () => {
    expect(
      parseTapTarget('?open=alerts&repo=github%3Aocto-demo%2Fwidgets'),
    ).toEqual({
      open: 'alerts',
      forge: 'github',
      fullName: 'octo-demo/widgets',
    });
    expect(
      parseTapTarget('?open=pipeline&repo=forgejo%3Ademo-lab%2Fportal'),
    ).toEqual({
      open: 'pipeline',
      forge: 'forgejo',
      fullName: 'demo-lab/portal',
    });
  });

  test.each([
    ['no dialog named', '?repo=github%3Aocto-demo%2Fwidgets'],
    ['a dialog that does not exist', '?open=other&repo=github%3Aocto-demo%2Fa'],
    ['no repository', '?open=alerts'],
    ['a repository without its forge', '?open=alerts&repo=octo-demo%2Fa'],
    ['an unknown forge', '?open=alerts&repo=nope%3Aocto-demo%2Fa'],
    ['a forge with no name', '?open=alerts&repo=github%3A'],
  ])('%s asks for nothing', (_, search) => {
    expect(parseTapTarget(search)).toBeNull();
  });
});

describe('parseNoticeTarget', () => {
  test('reads the line a tapped mention asked for', () => {
    expect(
      parseNoticeTarget('?notice=forgejo%3Ademo-lab%2Fportal%2312'),
    ).toEqual({ forge: 'forgejo', fullName: 'demo-lab/portal', number: 12 });
  });

  test.each([
    ['nothing', ''],
    ['no number', '?notice=forgejo%3Ademo-lab%2Fportal'],
    ['no repository', '?notice=forgejo%3A%2312'],
    ['an unknown forge', '?notice=nope%3Ademo-lab%2Fportal%2312'],
  ])('%s asks for nothing', (_, search) => {
    expect(parseNoticeTarget(search)).toBeNull();
  });
});

describe('parseAccessTarget', () => {
  test('reads the line a tapped access notice asked for', () => {
    expect(
      parseAccessTarget('?access=github%2Fdemo-lab%2Fportal%2Fpublic%2F'),
    ).toEqual({ accessId: 'github/demo-lab/portal/public/' });
  });

  test.each(['', '?access=', '?notice=forgejo%3Ademo-lab%2Fportal%2312'])(
    '%o asks for nothing',
    (search) => {
      expect(parseAccessTarget(search)).toBeNull();
    },
  );
});
