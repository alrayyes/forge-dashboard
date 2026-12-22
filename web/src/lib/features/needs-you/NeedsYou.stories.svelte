<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent, within } from "storybook/test";
  import type { AccessChange } from "./access-changes.js";
  import NeedsYou from "./NeedsYou.svelte";
  import type { PushMirror } from "./push-mirrors.js";
  import type { OfflineRunner } from "./offline-runners.js";
  import type { SecretAlert } from "./secret-alerts.js";
  import type { FailedDeployment } from "#lib/main-branches-deployed.js";
  import type { VulnerabilityReport } from "./vulnerability-reports.js";

  // The card above the default branches. Dummy data only.
  const { Story } = defineMeta({
    title: "Needs you/Card",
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
    secretType: "Example API Token",
    validity,
    createdAt: new Date(Date.now() - number * 3_600_000).toISOString(),
    url: `https://example.com/${fullName}/alerts/${number}`,
  });

  const report = (
    id: string,
    severity: VulnerabilityReport["severity"],
  ): VulnerabilityReport => ({
    forge: "github",
    fullName: "acme/widgets",
    id,
    title: "Example report title",
    severity,
    createdAt: new Date(Date.now() - 72 * 3_600_000).toISOString(),
    url: `https://example.com/acme/widgets/security/advisories/${id}`,
  });

  const mirror = (fullName: string, mirrors: number): PushMirror => ({
    forge: "forgejo",
    fullName,
    host: "mirror.example.net",
    error: "Authentication failed.",
    failingSince: new Date(Date.now() - 6 * 3_600_000).toISOString(),
    mirrors,
  });

  const failedDeploy = (): FailedDeployment => ({
    forge: "github",
    fullName: "octo-demo/gadgets",
    environment: "production",
    version: "v1.12.1",
    stillOn: "v1.12.0",
    at: new Date(Date.now() - 20 * 60_000).toISOString(),
    url: "https://example.com/octo-demo/gadgets/actions/runs/9",
  });

  const runner = (name: string): OfflineRunner => ({
    forge: "github",
    fullName: "acme/widgets",
    name,
    noRunnerOnline: true,
    offlineSince: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    url: "https://example.com/acme/widgets/settings/actions/runners",
  });

  const access = (
    kind: AccessChange["kind"],
    over: Partial<AccessChange>,
  ): AccessChange => ({
    id: `${kind}-1`,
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

  const ONE = [alert(2, "acme/auth-service", "active")];
  const MANY = [
    ...ONE,
    alert(5, "acme/billing", "unknown"),
    alert(26, "acme/web", "inactive"),
    alert(50, "acme/mobile", "active"),
    alert(74, "acme/infra", "active"),
  ];
</script>

<Story name="One leaked secret" args={{ alerts: ONE }} />

<Story
  name="More than three"
  args={{ alerts: MANY }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: /Show \d+ more/ }),
    );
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

<Story name="Access changes" args={{ alerts: [], access: ACCESS }} />

<Story
  name="Access change dismissed"
  args={{ alerts: [], access: ACCESS }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: /Dismiss.*deploy key/ }),
    );
    await expect(canvas.getByText(/^Dismissed: new deploy key/)).toBeVisible();
    await expect(canvas.getByRole("button", { name: /Undo/ })).toBeVisible();
  }}
/>

<Story name="Nothing" args={{ alerts: [] }} />
