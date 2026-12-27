/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  applicationServerKey,
  blockedSteps,
  cardState,
  type DeviceFacts,
  EVENT_CHOICES,
} from './card-state';

const facts: DeviceFacts = {
  ios: false,
  installed: false,
  supported: true,
  permission: 'default',
  subscribed: false,
  asking: false,
  saveFailed: false,
};

describe('cardState', () => {
  test('a device that was never asked is off', () => {
    expect(cardState(facts)).toBe('off');
  });

  test('an iPhone outside the Home Screen is told to install first', () => {
    // Safari hides the push API there, so this wins over "can't show".
    expect(cardState({ ...facts, ios: true, supported: false })).toBe(
      'ios-not-installed',
    );
  });

  test('an installed iPhone is judged like any browser', () => {
    expect(cardState({ ...facts, ios: true, installed: true })).toBe('off');
  });

  test('a browser without the push API says it cannot', () => {
    expect(cardState({ ...facts, supported: false })).toBe('unsupported');
  });

  test('a denied permission is blocked, even with an old subscription', () => {
    expect(cardState({ ...facts, permission: 'denied' })).toBe('blocked');
    expect(
      cardState({ ...facts, permission: 'denied', subscribed: true }),
    ).toBe('blocked');
  });

  test('waiting on the browser question is asking', () => {
    expect(cardState({ ...facts, asking: true })).toBe('asking');
  });

  test('allowed and kept by the server is on', () => {
    expect(
      cardState({ ...facts, permission: 'granted', subscribed: true }),
    ).toBe('on');
  });

  test('a save the server refused is off, with the failure shown', () => {
    expect(cardState({ ...facts, saveFailed: true })).toBe('failed');
  });
});

describe('EVENT_CHOICES', () => {
  test('names the sixteen choices, the alert one as the ticket words it', () => {
    expect(EVENT_CHOICES.map((c) => c.key)).toEqual([
      'branchRed',
      'branchGreen',
      'reviewRequested',
      'securityAlert',
      'runHeld',
      'accessTokenExpiring',
      'scheduledRunFailed',
      'runnerOffline',
      'mirrorFailed',
      'ownChangesRequested',
      'ownChecksFailed',
      'ownConflict',
      'mentionedOrAssigned',
      'deploymentFailed',
      'actionsAllowanceLow',
      'vulnerabilityReported',
      'accessChanged',
      'ownDequeued',
    ]);
    expect(EVENT_CHOICES.find((c) => c.key === 'securityAlert')?.label).toBe(
      'A new security alert opens',
    );
  });

  test('the access token switch is on the card under its own words', () => {
    expect(
      EVENT_CHOICES.find((c) => c.key === 'accessTokenExpiring'),
    ).toMatchObject({
      label: 'An organization’s access token is about to expire',
      hint: 'Once per token, 7 days before.',
      heard: true,
    });
  });

  test('green again is the one not listed as something you would hear', () => {
    expect(EVENT_CHOICES.filter((c) => !c.heard).map((c) => c.key)).toEqual([
      'branchGreen',
    ]);
  });
});

describe('blockedSteps', () => {
  test('Chrome on a computer points at the address bar', () => {
    const steps = blockedSteps('Mozilla/5.0 (X11; Linux) Chrome/120', false);
    expect(steps[0]).toContain('icon left of the address');
  });

  test('Chrome on a phone points at the menu', () => {
    const steps = blockedSteps(
      'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile',
      true,
    );
    expect(steps[0]).toContain('Site controls');
  });

  test('every browser ends on coming back to the switch', () => {
    for (const agent of ['Firefox/120', 'Version/17 Safari/605', 'Chrome/1']) {
      const steps = blockedSteps(agent, false);
      expect(steps.at(-1)).toBe('Come back here and turn the switch on.');
      expect(steps.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('applicationServerKey', () => {
  test('reads the base64url key the server sends', () => {
    expect([...applicationServerKey('AQID-_8')]).toEqual([1, 2, 3, 251, 255]);
  });
});
