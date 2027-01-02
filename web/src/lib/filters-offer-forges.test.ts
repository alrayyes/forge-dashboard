/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import { offerForges } from './filters';

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

// The Insights Forge pills go whole when one forge is in scope, unless a
// forge is picked, so the pick can be seen and cleared (#4273, #4615).
// https://github.com/alrayyes/forge-dashboard/issues/4273

const registerGithubOnly = () =>
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]);

describe('offerForges', () => {
  test('hides the group for one forge when nothing is picked', () => {
    expect(offerForges(new Set(['github']), '').hidden).toBe(true);
  });

  test('keeps the group and the picked forge for one forge when one is picked', () => {
    const offer = offerForges(new Set(['github']), 'forgejo');
    expect(offer.hidden).toBe(false);
    expect([...offer.forges].sort()).toEqual(['forgejo', 'github']);
  });

  test('a saved pick for a forge the server does not list holds nothing open', () => {
    resetForgeCapabilities();
    registerGithubOnly();
    const offer = offerForges(new Set(['github']), 'forgejo');
    expect(offer.hidden).toBe(true);
    expect([...offer.forges]).toEqual(['github']);
  });

  test('shows the group for two forges', () => {
    const offer = offerForges(new Set(['github', 'forgejo']), '');
    expect(offer.hidden).toBe(false);
    expect([...offer.forges].sort()).toEqual(['forgejo', 'github']);
  });
});
