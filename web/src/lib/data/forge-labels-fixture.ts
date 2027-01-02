// Test fixture: the forge entries the API sends, enough for the labels. Import
// it for its effect, as a page does by reading the API, or call
// `teachForgeLabels()` in a `beforeEach`. Under `bun test` it has to be the
// latter: the preload forgets the forges before every test. Not used by the
// app.
import { registerForgeCapabilities } from './forges';

export function teachForgeLabels() {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
    { forge: 'forgejo', capabilities: { label: 'Forgejo' } },
  ]);
}

teachForgeLabels();
