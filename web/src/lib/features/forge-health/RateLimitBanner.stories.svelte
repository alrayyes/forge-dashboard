<script module lang="ts">
  import { defineMeta } from "@storybook/addon-svelte-csf";
  import { expect, userEvent, within } from "storybook/test";
  import RateLimitBanner from "./RateLimitBanner.svelte";

  const { Story } = defineMeta({
    title: "RateLimitBanner",
    component: RateLimitBanner,
  });

  // A window still open whenever the catalogue is read.
  const resetsAt = new Date(Date.now() + 20 * 60_000).toISOString();
  const github = {
    kind: "readonly" as const,
    forge: "github",
    label: "GitHub",
    rest: true,
    graphql: true,
    resetsAt,
    helpUrl: "https://docs.example/rate-limits",
  };
  const low = {
    kind: "low" as const,
    label: "GitHub REST",
    resetsAt,
    remaining: 200,
    limit: 5000,
    band: "under 5%",
  };
</script>

<Story
  name="Read-only"
  args={{ alerts: [github] }}
  play={async ({ canvasElement }) => {
    const banner = within(canvasElement).getByRole("alert");
    await expect(banner).toHaveTextContent(
      "GitHub is rate limited. Read-only until",
    );
    const why = within(banner).getByText("Why?");
    await userEvent.click(why);
    await expect(
      within(banner).getByRole("link", {
        name: "GitHub's rate limit rules (opens in a new tab)",
      }),
    ).toBeVisible();
    await userEvent.click(within(banner).getByText("What still works"));
    await expect(within(banner).getAllByRole("listitem")).toHaveLength(3);
  }}
/>

<Story
  name="One budget spent, another forge running low"
  args={{
    alerts: [
      { ...github, graphql: false },
      { ...low, label: "Forgejo REST" },
    ],
  }}
  play={async ({ canvasElement }) => {
    const banner = within(canvasElement).getByRole("alert");
    await expect(banner).toHaveTextContent("GitHub's REST budget is spent.");
    await expect(banner).toHaveTextContent(
      "Rate limit running low — Forgejo REST, under 5% left",
    );
  }}
/>

<Story
  name="Running low"
  args={{ alerts: [low] }}
  play={async ({ canvasElement }) => {
    const banner = within(canvasElement).getByRole("status");
    await expect(banner).toHaveTextContent("requests left");
    await expect(canvasElement.querySelector("details")).toBeNull();
  }}
/>
