// The filters a list page's address sets for one visit (#6196). Only known
// names and values are read; anything else in the address is ignored.

import { PILL_GROUPS } from '#lib/data/pill-groups.js';
import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { isKnownForge } from '../../data/forges.js';
import { joinLabels, parsePick } from '../../label-filter.js';
import { labelKey } from '../../ui/label-name.js';
import { NO_MILESTONE } from './milestone-pick.js';
import { AGE_RANGES } from './offers.js';

export type AddressFilters = Pick<
  SharedFilterState,
  'shared' | 'pr' | 'issue' | 'view'
>;

// Picks that may repeat, and what one value of each has to look like. A repo
// and an author are forge-qualified ("github:acme/api").
const PICKS: Record<string, (value: string) => boolean> = {
  repo: (value) => /^[^:]+:[^/]+\/.+$/.test(value),
  label: () => true,
  author: (value) => /^[^:]+:.+$/.test(value),
  milestone: (value) => value === NO_MILESTONE || value.startsWith('t:'),
};

const isAge = (value: string) => AGE_RANGES.some((c) => c.value === value);
const isYesNo = (value: string) => value === 'yes' || value === 'no';
const inPillGroup = (group: 'ci' | 'merge' | 'review') => (value: string) =>
  (PILL_GROUPS[group] as readonly string[]).includes(value);

type Single = {
  // The name in the address.
  param: string;
  accepts: (value: string) => boolean;
  // What is kept for a value, where that isn't the value itself.
  kept?: Record<string, string>;
  // Where the value is kept: group and key.
  into: [keyof AddressFilters, string][];
};

const SINGLES: Single[] = [
  { param: 'forge', accepts: isKnownForge, into: [['shared', 'forge']] },
  { param: 'created', accepts: isAge, into: [['shared', 'created']] },
  { param: 'updated', accepts: isAge, into: [['shared', 'updated']] },
  {
    param: 'from',
    accepts: (value) => value === 'outside',
    into: [['shared', 'from']],
  },
  { param: 'ci', accepts: inPillGroup('ci'), into: [['pr', 'ci']] },
  { param: 'merge', accepts: inPillGroup('merge'), into: [['pr', 'merge']] },
  { param: 'review', accepts: inPillGroup('review'), into: [['pr', 'review']] },
  {
    param: 'auto-merge',
    accepts: (value) => value === 'on' || value === 'off',
    into: [['pr', 'autoMerge']],
  },
  // Pull requests read `refs`, issues `refBy`; each page reads its own.
  {
    param: 'refs',
    accepts: (value) =>
      isYesNo(value) || value === 'closes' || value === 'refs',
    into: [
      ['pr', 'refs'],
      ['issue', 'refBy'],
    ],
  },
  // What an Insights count leaves out or lets in (#6197).
  {
    param: 'drafts',
    accepts: isYesNo,
    kept: { yes: '1', no: '' },
    into: [['view', 'drafts']],
  },
  {
    param: 'dependency-dashboard',
    accepts: (value) => value === 'hide' || value === 'show',
    kept: { hide: '1', show: '' },
    into: [['issue', 'hideDependencyDashboard']],
  },
];

// The filters in an address's query, or null when it names none.
export function parseAddressFilters(search: string): AddressFilters | null {
  const query = new URLSearchParams(search);
  const found: AddressFilters = { shared: {}, pr: {}, issue: {}, view: {} };
  let any = false;
  const keep = (group: keyof AddressFilters, key: string, value: string) => {
    found[group][key] = value;
    any = true;
  };

  for (const [key, accepts] of Object.entries(PICKS)) {
    const values = query.getAll(key).map(labelKey).filter(accepts);
    const pick = joinLabels(parsePick(values.join('\n')));
    if (pick) keep('shared', key, pick);
  }
  // Matching compares lower case, as the title box saves it.
  const title = query.get('title')?.toLowerCase();
  if (title) keep('shared', 'title', title);
  for (const { param, accepts, kept, into } of SINGLES) {
    const value = query.get(param);
    if (value === null || !accepts(value)) continue;
    for (const [group, key] of into) keep(group, key, kept?.[value] ?? value);
  }
  return any ? found : null;
}
