// What the server answers on the Releases page, for its component tests.

const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

export const release = (over: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: 'demo-org/gadget-api',
  id: 1,
  tag: 'v2.1.0',
  name: 'v2.1.0',
  url: 'https://github.com/demo-org/gadget-api/releases/tag/v2.1.0',
  publishedAt: minutesAgo(35),
  prerelease: false,
  latest: true,
  summary: 'Adds the gadget.',
  ...over,
});

export const LIST = [
  release(),
  release({
    id: 2,
    tag: 'v3.0.0-rc.1',
    name: 'Release candidate',
    prerelease: true,
    latest: false,
    repo: 'demo-org/widget-ui',
    publishedAt: minutesAgo(120),
    url: 'https://github.com/demo-org/widget-ui/releases/tag/v3.0.0-rc.1',
  }),
  release({
    id: 3,
    forge: 'forgejo',
    repo: 'demo-org/forge-tools',
    tag: 'v0.4.0',
    name: 'v0.4.0',
    latest: false,
    summary: '',
    publishedAt: minutesAgo(3000),
    url: 'https://forge.example/demo-org/forge-tools/releases/tag/v0.4.0',
  }),
];

export function body(
  releases: unknown[] = LIST,
  over: Record<string, unknown> = {},
) {
  return {
    releases,
    total: releases.length,
    all: releases.length,
    page: 1,
    perPage: 25,
    counts: {
      published: 2,
      prerelease: 1,
      github: 2,
      forgejo: 1,
      latest: 1,
      repositories: [
        { forge: 'forgejo', repo: 'demo-org/forge-tools', count: 1 },
        { forge: 'github', repo: 'demo-org/gadget-api', count: 1 },
        { forge: 'github', repo: 'demo-org/widget-ui', count: 1 },
      ],
    },
    forges: [
      { forge: 'github', readable: true },
      { forge: 'forgejo', readable: true },
    ],
    filling: false,
    ...over,
  };
}

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

export const WAITING = [
  {
    forge: 'github',
    repo: 'demo-org/gadget-api',
    number: 12,
    title: 'chore(main): release 2.2.0',
  },
  {
    forge: 'forgejo',
    repo: 'demo-org/forge-tools',
    number: 4,
    title: 'chore(main): release 0.5.0',
  },
];
