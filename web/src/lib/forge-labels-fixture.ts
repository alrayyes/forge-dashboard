// Test fixture: the forge entries the API sends, enough for the labels. Import
// it for its effect, as a page does by reading the API, or call
// `teachForgeLabels()` in a `beforeEach` where another file's reset could run
// in between. Not used by the app.
import { registerForgeCapabilities } from './forges';

export function teachForgeLabels() {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
    { forge: 'forgejo', capabilities: { label: 'Forgejo' } },
  ]);
}

teachForgeLabels();

// The same with what each forge says about its advisories and status page.
export function teachForgeFacts() {
  registerForgeCapabilities([
    {
      forge: 'github',
      capabilities: {
        label: 'GitHub',
        advisorySource: 'dependabot',
        advisorySourceLabel: 'Dependabot',
        advisoryUnknownNeedsReason: false,
        statusPageUrl: 'https://www.githubstatus.com/',
      },
    },
    {
      forge: 'forgejo',
      capabilities: {
        label: 'Forgejo',
        advisorySource: 'osv',
        advisorySourceLabel: 'OSV',
        advisoryUnknownNeedsReason: true,
        statusPageUrl: '',
      },
    },
  ]);
}
