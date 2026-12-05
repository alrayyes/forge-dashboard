<script module lang="ts">
  import { defineMeta } from "@storybook/addon-svelte-csf";
  import { expect, within } from "storybook/test";
  import EarlierDataNotice from "./EarlierDataNotice.svelte";

  const { Story } = defineMeta({
    title: "EarlierDataNotice",
    component: EarlierDataNotice,
    args: { besideBanner: false, ago: () => "3h ago" },
  });

  const since = "2026-01-01T06:28:00Z";
  const github = { label: "GitHub", staleSince: since };
  const forgejo = { label: "Forgejo", staleSince: since };
</script>

<Story
  name="One forge"
  args={{ forges: [github] }}
  play={async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveTextContent(
      "GitHub isn't answering yet, so rows marked Earlier data may be an earlier answer from 3h ago, and no action can run on them until it does.",
    );
    await expect(
      canvasElement.querySelector("[aria-live='off']"),
    ).toHaveTextContent("3h ago");
  }}
/>

<Story
  name="Two forges, with no rows to date"
  args={{ forges: [{ label: "GitHub" }, { label: "Forgejo" }] }}
  play={async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveTextContent(
      "GitHub and Forgejo aren't answering yet, so rows marked Earlier data may be an earlier answer, and no action can run on them until they do.",
    );
    await expect(canvasElement.querySelector("[aria-live]")).toBeNull();
  }}
/>

<!-- A restart: every forge carries saved rows and none was asked yet. -->
<Story
  name="Starting up"
  args={{
    forges: [
      { ...github, starting: true },
      { ...forgejo, starting: true },
    ],
  }}
  play={async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveTextContent(
      "Forge Board is starting up, so rows marked Earlier data are saved from 3h ago until GitHub and Forgejo answer, and no action can run on them until then.",
    );
  }}
/>

<!-- The unreachable banner above it already says what the marked rows are. -->
<Story
  name="Beside the unreachable banner"
  args={{ forges: [forgejo], besideBanner: true }}
  play={async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveTextContent(
      "Forgejo isn't answering yet either, and its rows are from 3h ago.",
    );
  }}
/>
