import { expect, test } from 'bun:test';
import { mainBranchesBody } from '../tests/main-branches-body-helper';

test('sends an empty forge list when a spec states none', () => {
  expect(mainBranchesBody({ branches: [] }).forges).toEqual([]);
});

test('keeps the forges a spec states', () => {
  const forges = [{ forge: 'github' }];
  expect(mainBranchesBody({ forges }).forges).toBe(forges);
});
