/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { AutoUpdate } from '#lib/data/auto-update.js';
import { imposeChoice } from './requests';

describe('imposeChoice', () => {
  const page: AutoUpdate = {
    enabled: true,
    source: 'page',
    unavailable: null,
  };

  test('a choice never draws over what the page setting decides', () => {
    expect(imposeChoice(page, false)).toEqual(page);
    expect(imposeChoice(page, null)).toEqual(page);
  });
});
