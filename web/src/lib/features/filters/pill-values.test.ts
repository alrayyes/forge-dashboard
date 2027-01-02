import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  forgeIds,
  forgeLabelOf,
  resetForgeCapabilities,
} from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { forgePillList } from './pill-values.js';

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

test('one Forge pill per forge the server reports, with its label', () => {
  expect(forgeIds().length).toBeGreaterThan(0);
  expect(forgePillList()).toEqual(
    forgeIds().map((id) => ({ id, label: forgeLabelOf(id) })),
  );
});
