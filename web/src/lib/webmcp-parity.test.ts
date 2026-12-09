/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createWebMCPTools, SETTINGS_FIELDS } from './webmcp-tools';

// Every API operation is reachable through WebMCP, or says why it isn't, or is
// on the list of tools still to come. A new operation in api/openapi.yaml with
// none of the three fails here, so a capability can't ship that an in-browser
// agent can't reach. The server MCP has the same test in Go
// (internal/api/mcp_parity_test.go) and the same exclusion list: the
// `x-mcp-excluded` reason on the operation in the spec.
// https://github.com/alrayyes/forge-dashboard/issues/1503

interface Spec {
  paths?: Record<string, Record<string, unknown>>;
}

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch'];

/** Every operation in a parsed spec, with its exclusion reason if it has one. */
function specOperations(spec: Spec): {
  ids: string[];
  excluded: Map<string, string>;
} {
  const ids: string[] = [];
  const excluded = new Map<string, string>();
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    for (const method of METHODS) {
      const op = item[method] as Record<string, unknown> | undefined;
      if (!op) continue;
      const id = op.operationId;
      if (typeof id !== 'string' || id === '') {
        throw new Error(`${method.toUpperCase()} ${path} has no operationId`);
      }
      if (ids.includes(id)) throw new Error(`operationId ${id} is used twice`);
      ids.push(id);
      const reason = op['x-mcp-excluded'];
      if (reason !== undefined) {
        if (typeof reason !== 'string' || reason.trim() === '') {
          throw new Error(`${id}: x-mcp-excluded must be a written reason`);
        }
        excluded.set(id, reason);
      }
    }
  }

  return { ids, excluded };
}

/** What is wrong with how a spec's operations are covered; empty when nothing. */
function parityProblems(
  spec: Spec,
  toolOperations: Record<string, string>,
  pending: Record<string, string>,
): string[] {
  const { ids, excluded } = specOperations(spec);
  const problems: string[] = [];
  const covered = new Map<string, string>();
  const add = (id: string, how: string) => {
    const prev = covered.get(id);
    if (prev) problems.push(`${id} is both ${prev} and ${how}`);
    covered.set(id, how);
  };
  for (const [tool, id] of Object.entries(toolOperations)) {
    if (!ids.includes(id)) {
      problems.push(`tool ${tool} maps to ${id}, which is not in the spec`);
    }
    add(id, `tool ${tool}`);
  }
  for (const id of excluded.keys()) add(id, 'excluded');
  for (const [id, reason] of Object.entries(pending)) {
    if (reason.trim() === '') problems.push(`pending ${id} has no reason`);
    if (!ids.includes(id)) {
      problems.push(`pending ${id} is not in the spec`);
    }
    add(id, 'pending');
  }
  for (const id of ids) {
    if (!covered.has(id)) {
      problems.push(
        `${id} has no WebMCP tool, no x-mcp-excluded reason and no pending entry`,
      );
    }
  }

  return problems;
}

const NOT_YET = 'not yet: its tool arrives in a later small pull request';

// Operations whose WebMCP tool is still to come, one resource at a time. A pull
// request that adds a tool moves its operation out of here; the test refuses
// an operation that is both.
const PENDING_OPERATIONS = [
  'getSession',
  'listCredentials',
  'deleteCredential',
  'renameCredential',
  'putSettings',
  'getTheme',
  'setTheme',
  'getTimezone',
  'setTimezone',
  'ignoreRepo',
  'unignoreRepo',
  'enableAutoUpdateBranch',
  'disableAutoUpdateBranch',
  'enableRebaseBots',
  'disableRebaseBots',
  'mergePullRequest',
  'enablePullRequestAutoMerge',
  'cancelPullRequestAutoMerge',
  'closePullRequest',
  'reopenPullRequest',
  'closeIssue',
  'reopenIssue',
  'commentOnIssue',
  'rerunPullRequestChecks',
  'rerunMainBranchChecks',
  'cancelWorkflowRun',
  'hidePullRequest',
  'unhidePullRequest',
  'updatePullRequestBranch',
  'postPullRequestDependabotAction',
  'postPullRequestRenovateRebase',
  'cancelPullRequestRenovateRebase',
  'queueAction',
  'cancelQueuedAction',
  'getVersion',
  'getForgeApiStats',
  'getWebhookFactStats',
  'refreshDashboard',
];
const PENDING: Record<string, string> = Object.fromEntries(
  PENDING_OPERATIONS.map((id) => [id, NOT_YET]),
);

const tools = createWebMCPTools({
  getDashboard: async () => ({}),
});
// Tools that read the dashboard stream: a job list has no HTTP operation, so
// these carry no operationId and nothing in the spec to cover.
const STREAM_TOOLS = ['get_main_branch_checks', 'get_pull_request_checks'];

const TOOL_OPERATIONS: Record<string, string> = Object.fromEntries(
  tools.flatMap((t) => (t.operationId ? [[t.name, t.operationId]] : [])),
);

const realSpec = Bun.YAML.parse(
  await Bun.file(new URL('../../../api/openapi.yaml', import.meta.url)).text(),
) as Spec;

const fakeSpec = (extra: Record<string, unknown> = {}): Spec => ({
  paths: {
    '/api/a': { get: { operationId: 'getA' } },
    '/api/b': { post: { operationId: 'postB', 'x-mcp-excluded': 'a probe' } },
    '/api/c': { get: { operationId: 'getC' } },
    ...Object.fromEntries(
      Object.entries(extra).map(([p, op]) => [p, { get: op }]),
    ),
  },
});

describe('the WebMCP parity check', () => {
  test('passes when each operation has a tool, an exclusion or a pending entry', () => {
    expect(
      parityProblems(fakeSpec(), { tool_a: 'getA' }, { getC: NOT_YET }),
    ).toEqual([]);
  });

  test('fails for a new operation with none of the three', () => {
    const spec = fakeSpec({ '/api/new': { operationId: 'getNew' } });
    expect(parityProblems(spec, { tool_a: 'getA' }, { getC: NOT_YET })).toEqual(
      [
        'getNew has no WebMCP tool, no x-mcp-excluded reason and no pending entry',
      ],
    );
  });

  test('fails for a tool that maps to an operation the spec lacks', () => {
    expect(
      parityProblems(
        fakeSpec(),
        { tool_a: 'getA', ghost: 'getGhost' },
        { getC: NOT_YET },
      ),
    ).toContain('tool ghost maps to getGhost, which is not in the spec');
  });

  test('fails for an operation that is both pending and covered', () => {
    expect(
      parityProblems(
        fakeSpec(),
        { tool_a: 'getA' },
        { getA: NOT_YET, getC: NOT_YET },
      ),
    ).toContain('getA is both tool tool_a and pending');
  });

  test('fails for a pending entry without a reason, or for an unknown operation', () => {
    const problems = parityProblems(
      fakeSpec(),
      { tool_a: 'getA' },
      { getC: ' ', getGone: NOT_YET },
    );
    expect(problems).toContain('pending getC has no reason');
    expect(problems).toContain('pending getGone is not in the spec');
  });

  test('refuses an exclusion with no written reason', () => {
    const spec: Spec = {
      paths: { '/x': { get: { operationId: 'x', 'x-mcp-excluded': '' } } },
    };
    expect(() => specOperations(spec)).toThrow('written reason');
  });
});

describe('api/openapi.yaml against the WebMCP tools', () => {
  test('every operation has a tool, an exclusion or a pending entry', () => {
    expect(parityProblems(realSpec, TOOL_OPERATIONS, PENDING)).toEqual([]);
  });

  test('every tool maps to an operation in the spec', () => {
    const { ids } = specOperations(realSpec);
    for (const tool of tools) {
      if (tool.operationId) expect(ids).toContain(tool.operationId);
    }
  });

  test('only the stream-backed tools go without an operation', () => {
    expect(tools.filter((t) => !t.operationId).map((t) => t.name)).toEqual(
      STREAM_TOOLS,
    );
  });

  test('every tool has a description, and an object input schema if any', () => {
    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(40);
      if (tool.inputSchema) {
        expect((tool.inputSchema as { type: string }).type).toBe('object');
      }
    }
  });
});

// The page's get_settings passes a settings summary through a list of fields.
// A field the summary gains has to be on that list, or the page's answer and
// the server's drift apart (#5206). A field left out is named here with
// its reason.
const SETTINGS_LEFT_OUT: Record<string, string> = {
  forgejoOAuthNeedsSignIn: 'web half of #5075 decides how to surface it',
  githubOAuthNeedsSignIn: 'web half of #5075 decides how to surface it',
};

describe('SettingsSummary against the WebMCP get_settings fields', () => {
  const summary = (
    realSpec as unknown as {
      components: {
        schemas: { SettingsSummary: { properties: Record<string, unknown> } };
      };
    }
  ).components.schemas.SettingsSummary.properties;

  test('every field of the summary is returned or says why it is left out', () => {
    const missing = Object.keys(summary).filter(
      (f) =>
        !(SETTINGS_FIELDS as string[]).includes(f) && !(f in SETTINGS_LEFT_OUT),
    );
    expect(missing).toEqual([]);
  });

  test('no returned field is one the summary lacks', () => {
    const extra = (SETTINGS_FIELDS as string[]).filter((f) => !(f in summary));
    expect(extra).toEqual([]);
  });
});
