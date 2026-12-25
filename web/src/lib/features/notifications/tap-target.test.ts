import { describe, expect, test } from 'bun:test';
import { teachShippedForges } from '../../forges-fixture.js';
import { parseTapTarget } from './tap-target.js';

teachShippedForges();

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
