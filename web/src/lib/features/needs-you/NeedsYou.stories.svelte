<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent, within } from "storybook/test";
  import NeedsYou from "./NeedsYou.svelte";
  import type { SecretAlert } from "./secret-alerts.js";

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

<Story name="Nothing" args={{ alerts: [] }} />
