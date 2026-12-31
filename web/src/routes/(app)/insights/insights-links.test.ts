/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { parseAddressFilters } from '#lib/features/filters/index.js';
import { listHref } from '#lib/features/insights/index.js';

// What Insights' count links say is what the list pages read back. It takes two
// features, so it sits beside the route.

const NO_SCOPE = {
  forge: '',
  repo: [],
  author: [],
  label: [],
  title: '',
  from: '',
  showDependencyDashboard: false,
};
const query = (href: string) => href.slice(href.indexOf('?'));

describe('listHref', () => {
  test('carries the filters that scope the charts', () => {
    const scope = {
      ...NO_SCOPE,
      forge: 'github',
      repo: ['github:acme/a', 'github:acme/b'],
      author: ['github:ann'],
      label: ['kind/bug'],
      title: 'a & b',
      from: 'outside',
    };
    const read = parseAddressFilters(
      query(listHref('pull-requests', scope, { ci: 'success' })),
    );
    expect(read?.shared).toEqual({
      forge: 'github',
      repo: 'github:acme/a\ngithub:acme/b',
      author: 'github:ann',
      label: 'kind/bug',
      title: 'a & b',
      from: 'outside',
    });
    expect(read?.pr).toEqual({ ci: 'passing' });
  });
});
