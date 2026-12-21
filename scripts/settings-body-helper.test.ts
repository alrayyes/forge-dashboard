import { expect, test } from 'bun:test';
import {
  settingsBody,
  settingsSummaryBody,
} from '../tests/settings-body-helper';

test('a settings body is a user with nothing connected', () => {
  const body = settingsBody({});
  expect(body.githubAppInstalled).toBe(false);
  expect(body.forgejoOAuthConfigured).toBe(false);
});

test('what a spec states wins', () => {
  expect(settingsBody({ githubAppInstalled: true }).githubAppInstalled).toBe(
    true,
  );
});

test('the summary also carries the webhook and the timezone', () => {
  const body = settingsSummaryBody({ timezone: 'UTC' });
  expect(body.webhookConfigured).toBe(false);
  expect(body.timezone).toBe('UTC');
});
