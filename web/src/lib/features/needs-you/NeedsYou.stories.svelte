<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent, within } from "storybook/test";
  import type { AccessChange } from "./access-changes.js";
  import type { ExpiringAccessToken } from "./access-tokens.js";
  import type { ForgeNotification } from "#lib/data/forge-notifications.js";
  import NeedsYou from "./NeedsYou.svelte";
  import type { PushMirror } from "./push-mirrors.js";
  import type { OfflineRunner } from "./offline-runners.js";
  import type { SecretAlert } from "#lib/data/secret-alerts.js";
  import type { FailedDeployment } from "#lib/main-branches-deployed.js";
  import type {
    FailedScheduledRun,
    InactiveSchedule,
    MissedRun,
  } from "./main-branches-scheduled.js";
  import type { VulnerabilityReport } from "#lib/data/vulnerability-reports.js";
  import type { MainBranch } from "#lib/main-branches.js";
  import type { Schema } from "#lib/data/api.js";

  type PullRequest = Schema<"PullRequest">;

  // The list on the Needs you page. Dummy data only.
  const { Story } = defineMeta({
    title: "Needs you/Page",
    component: NeedsYou,
    args: { ago: () => "2h ago" },
  });

  const alert = (
    number: number,
    fullName: string,
    validity: SecretAlert["validity"],
  ): SecretAlert => ({
    forge: "github",
    fullName,
    number,
    hideId: `secret-${number}`,
    secretType: "Example API Token",
    validity,
    createdAt: new Date(Date.now() - number * 3_600_000).toISOString(),
    url: `https://example.com/${fullName}/alerts/${number}`,
  });

  const accessToken = (
    name: string,
    owner: string,
    days: number,
  ): ExpiringAccessToken => ({
    forge: "github",
    organization: "demo-org",
    hideId: `${name}:${days}`,
    name,
    owner,
    expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
    expired: days <= 0,
    url: "https://example.com/demo-org/tokens",
  });

  const report = (
    id: string,
    severity: VulnerabilityReport["severity"],
  ): VulnerabilityReport => ({
    forge: "github",
    fullName: "acme/widgets",
    id,
    hideId: `report-${id}`,
    title: "Example report title",
    severity,
    createdAt: new Date(Date.now() - 72 * 3_600_000).toISOString(),
    url: `https://example.com/acme/widgets/security/advisories/${id}`,
  });

  const mirror = (fullName: string, mirrors: number): PushMirror => ({
    forge: "forgejo",
    fullName,
    host: "mirror.example.net",
    hideId: `mirror-${fullName}`,
    error: "Authentication failed.",
    failingSince: new Date(Date.now() - 6 * 3_600_000).toISOString(),
    mirrors,
  });

  const failedDeploy = (): FailedDeployment => ({
    forge: "github",
    fullName: "octo-demo/gadgets",
    environment: "production",
    hideId: "deployment-1",
    version: "v1.12.1",
    stillOn: "v1.12.0",
    at: new Date(Date.now() - 20 * 60_000).toISOString(),
    url: "https://example.com/octo-demo/gadgets/actions/runs/9",
  });

  const scheduledRun = (workflow: string): FailedScheduledRun => ({
    forge: "github",
    fullName: "octo-demo/gadgets",
    workflow,
    name: workflow,
    hideId: `scheduled-${workflow}`,
    at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    url: "https://example.com/octo-demo/gadgets/actions/runs/12",
    commit: "0123456789abcdef0123456789abcdef01234567",
  });

  const missedRun = (name: string, repo: string): MissedRun => ({
    forge: "forgejo",
    fullName: repo,
    branch: "main",
    workflow: "backups.yml",
    name,
    state: "unknown",
    firstDueAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    dueCount: 1,
    url: "https://example.com/demo-org/infra/actions?workflow=backups.yml",
    lastRunAt: new Date(Date.now() - 27 * 3_600_000).toISOString(),
    lastRunUrl: "https://example.com/demo-org/infra/actions/runs/7",
    // A story reads no server, so it can't be told the connection may run it.
    runByHand: { available: false },
    lastRunByHand: null,
    hideId: `missed-${repo}`,
  });

  const inactiveSchedule = (repo: string): InactiveSchedule => ({
    forge: "github",
    fullName: repo,
    workflow: "links.yml",
    name: "Check for broken links",
    url: "https://github.com/demo-org/website/actions/workflows/links.yml",
    hideId: `inactive-${repo}`,
  });

  const runner = (name: string): OfflineRunner => ({
    forge: "github",
    fullName: "acme/widgets",
    name,
    hideId: `runner-${name}`,
    noRunnerOnline: true,
    offlineSince: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    url: "https://example.com/acme/widgets/settings/actions/runners",
  });

  const access = (
    kind: AccessChange["kind"],
    over: Partial<AccessChange>,
  ): AccessChange => ({
    id: `${kind}-1`,
    hideId: `${kind}-1`,
    forge: "github",
    fullName: "demo-lab/portal",
    kind,
    at: new Date(Date.now() - 3_600_000).toISOString(),
    url: `https://example.com/demo-lab/portal/settings/${kind}`,
    ...over,
  });
  const ACCESS = [
    access("public", { fullName: "octo-demo/gadgets" }),
    access("deployKey", { subject: "build-server", canWrite: true }),
    access("collaborator", {
      subject: "demo-friend",
      fullName: "octo-demo/widgets",
    }),
  ];

  const notification = (
    number: number,
    kind: ForgeNotification["kind"],
    title: string,
  ): ForgeNotification => ({
    forge: "forgejo",
    fullName: "demo-org/infra",
    number,
    hideId: `notice-${number}`,
    title,
    kind,
    kinds: [kind],
    isPullRequest: kind === "reviewRequest",
    at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    url: `https://example.com/demo-org/infra/issues/${number}`,
  });

  const waitingRun = (runId: number, name: string) => ({
    runId,
    name,
    url: `https://example.com/acme/widgets/actions/runs/${runId}`,
    headSha: "0123456789abcdef0123456789abcdef01234567",
    headOwner: "acme",
    deployment: false,
    since: new Date(Date.now() - 3_600_000).toISOString(),
  });

  const waitingPull = (number: number, runs: ReturnType<typeof waitingRun>[]) =>
    ({
      forge: "github",
      repo: "acme/widgets",
      number,
      title: "Example change",
      url: `https://example.com/acme/widgets/pull/${number}`,
      ci: "pending",
      checks: {
        passed: 2,
        running: 0,
        waiting: 0,
        failed: 0,
        held: runs.length,
      },
      runAwaitingApproval: "waiting",
      approval: { hideId: `approval-${number}`, runs },
    }) as unknown as PullRequest;

  const waitingBranch = () =>
    ({
      forge: "github",
      fullName: "acme/gadgets",
      url: "https://example.com/acme/gadgets",
      branch: "main",
      approval: { hideId: "approval-main", runs: [waitingRun(4, "CI")] },
      deploymentApprovals: [
        {
          hideId: "deployment-main",
          runs: [
            {
              ...waitingRun(5, "Release"),
              deployment: true,
              environments: ["production"],
              tag: "v1.4.0",
            },
          ],
        },
      ],
    }) as unknown as MainBranch;

  const ONE = [alert(2, "acme/auth-service", "active")];
  const MANY = [
    ...ONE,
    alert(5, "acme/billing", "unknown"),
    alert(26, "acme/web", "inactive"),
    alert(50, "acme/mobile", "active"),
    alert(74, "acme/infra", "active"),
  ];
</script>

<Story
  name="Waiting approvals"
  args={{
    alerts: [],
    pulls: [
      waitingPull(128, [waitingRun(1, "CI")]),
      waitingPull(135, [waitingRun(2, "CI"), waitingRun(3, "Lint")]),
    ],
    branches: [waitingBranch()],
  }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getAllByRole("button", { name: /^Approve/ }),
    ).toHaveLength(4);
    await expect(
      canvas.getByText(
        "Deployment waiting for approval on production of acme/gadgets (v1.4.0).",
      ),
    ).toBeVisible();
  }}
/>

<Story name="One leaked secret" args={{ alerts: ONE }} />

<Story
  name="Every line at once"
  args={{ alerts: MANY }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole("listitem")).toHaveLength(5);
  }}
/>

<Story
  name="Secret and vulnerability reports"
  args={{
    alerts: ONE,
    reports: [report("GHSA-aaaa", "high"), report("GHSA-bbbb", undefined)],
  }}
/>

<Story
  name="Failing push mirrors"
  args={{
    alerts: [],
    mirrors: [mirror("demo-lab/infra", 1), mirror("demo-lab/web", 3)],
    onSync: async () => ({
      result: "stillFailing",
      error: "Authentication failed.",
    }),
  }}
/>

<Story
  name="Offline runner"
  args={{ alerts: [], runners: [runner("demo-runner-1")] }}
/>

<Story
  name="Failed deployment"
  args={{ alerts: [], deployments: [failedDeploy()] }}
/>

<Story
  name="Failed scheduled runs"
  args={{
    alerts: [],
    scheduled: [
      {
        ...scheduledRun("nightly.yml"),
        lastRunByHand: {
          id: 12,
          status: "success",
          url: "https://example.com/demo-org/infra/actions/runs/12",
          commit: "d98f3c2",
          startedAt: new Date(Date.now() - 3_600_000).toISOString(),
          finishedAt: new Date(Date.now() - 3_500_000).toISOString(),
          branch: "main",
        },
      },
      scheduledRun("weekly.yml"),
    ],
  }}
/>

<Story
  name="Missed scheduled runs"
  args={{
    alerts: [],
    missed: [
      missedRun("Check the backups", "demo-org/infra"),
      missedRun("Check for broken links", "demo-org/website"),
    ],
  }}
/>

<Story
  name="Schedules turned off"
  args={{ alerts: [], inactive: [inactiveSchedule("demo-org/website")] }}
/>

<Story name="Access changes" args={{ alerts: [], access: ACCESS }} />

<Story
  name="Expiring access tokens"
  args={{
    alerts: [],
    accessTokens: [
      accessToken("nightly-sync", "demo-maintainer", -1),
      accessToken("release-bot", "demo-user", 3),
    ],
  }}
/>

<Story
  name="One hidden, with Undo"
  args={{ alerts: MANY }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", {
        name: "More actions for leaked secret in acme/auth-service",
      }),
    );
    await userEvent.click(canvas.getByRole("menuitem", { name: "Hide this" }));
    await expect(
      canvas.getByText("Hid leaked secret in acme/auth-service."),
    ).toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: /Undo/ })).toHaveFocus();
  }}
/>

<Story
  name="Hidden ones shown"
  args={{
    alerts: [{ ...ONE[0], hidden: true }, ...MANY.slice(1, 3)],
    runners: [
      {
        ...runner("demo-runner-1"),
        hidden: true,
        hiddenUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      },
    ],
  }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "2 hidden" }));
    await expect(canvas.getByText("Hidden · back in 7 days")).toBeVisible();
  }}
/>

<Story
  name="Everything hidden"
  args={{ alerts: MANY.map((a) => ({ ...a, hidden: true })) }}
/>

<Story
  name="Forge notifications"
  args={{
    alerts: [],
    notifications: [
      notification(97, "mention", "Update terraform to v1.12.3"),
      notification(98, "assigned", "Rotate the demo certificate"),
      notification(99, "reviewRequest", "Add a health check"),
    ],
  }}
/>

<Story name="Nothing" args={{ alerts: [] }} />

<Story
  name="Some lists unread"
  args={{ alerts: ONE, unread: ["leaked-secrets", "main-branches"] }}
/>

<Story
  name="Nothing known, one list unread"
  args={{ alerts: [], unread: ["push-mirrors"] }}
/>
