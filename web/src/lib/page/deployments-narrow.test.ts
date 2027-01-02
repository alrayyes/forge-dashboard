import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_DEPLOYMENT_FILTER,
  deploymentFilterFrom,
} from '../features/deployments/index.js';
import { narrowedDeployments } from './deployments-narrow.js';

const row = { forge: 'github', fullName: 'demo/widgets' };
const key = 'github:demo/widgets';

describe('the Deployments tab narrowed to one repository', () => {
  test('drops every other pick, so no environment of it is left out', () => {
    const saved = {
      deploymentStatus: 'deployed',
      deploymentEnvironment: 'staging',
      deploymentRepo: 'github:demo/gadgets',
      deploymentSearch: 'v2',
      deploymentSort: 'newest',
    };

    expect(deploymentFilterFrom(narrowedDeployments(saved, row))).toEqual({
      ...DEFAULT_DEPLOYMENT_FILTER,
      repo: key,
      sort: 'newest',
    });
  });

  test.each([{}, { deploymentSort: 'behind' }])(
    'sorts by status for %j, since Most behind leaves rows out',
    (saved) => {
      expect(deploymentFilterFrom(narrowedDeployments(saved, row)).sort).toBe(
        'status',
      );
    },
  );
});
