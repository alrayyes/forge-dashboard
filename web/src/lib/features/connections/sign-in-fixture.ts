// The forges a login-page test has the server offer. Named here, where forge
// names are allowed, so the page's own tests don't carry them.
import type { Schema } from '../../data/api.js';

export const first = {
  forge: 'github',
  label: 'GitHub',
  icon: 'github',
} satisfies Schema<'AuthMethodForge'>;
export const second = {
  forge: 'forgejo',
  label: 'Forgejo',
  icon: 'forgejo',
} satisfies Schema<'AuthMethodForge'>;
export const both: Schema<'AuthMethods'>['oauth'] = [first, second];
