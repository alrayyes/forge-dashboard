<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, fn, userEvent, within } from "storybook/test";
  import UnreachableBanner from "./UnreachableBanner.svelte";
  import { teachShippedForges } from "../../forges-fixture";
  teachShippedForges();

  const { Story } = defineMeta({
    title: "UnreachableBanner",
    component: UnreachableBanner,
    args: { earlier: false, ago: () => "3h ago", onretry: fn() },
  });

  const since = "2026-01-01T06:28:00Z";
  const github = {
    forge: "github",
    label: "GitHub",
    statusPageUrl: "https://www.githubstatus.com/",
    errorKind: "unreachable",
    staleSince: since,
  };
  const forgejo = {
    forge: "forgejo",
    label: "Forgejo",
    errorKind: "unreachable",
    staleSince: since,
  };
  const words = (root: HTMLElement) =>
    root
      .querySelector(".unreachable-banner-text")
      ?.textContent?.replace(/\s+/g, " ")
      .trim();
</script>

<Story
  name="One forge"
  args={{ down: [github] }}
  play={async ({ canvasElement, args }) => {
    const banner = within(canvasElement).getAllByRole("status")[0];
    await expect(words(banner)).toMatch(
      /^GitHub is unreachable\. Showing data from .+, 3h ago\. Retrying automatically\.$/,
    );
    const link = within(banner).getByRole("link", {
      name: "GitHub status (opens in a new tab)",
    });
    await expect(link).toHaveAttribute("href", github.statusPageUrl);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await userEvent.click(
      within(banner).getByRole("button", { name: "Retry" }),
    );
    await expect(args.onretry).toHaveBeenCalled();
  }}
/>

<!-- A refused budget is not an outage (#6344): no status page, and the reset
     time. -->
<Story
  name="Rate limited"
  args={{
    down: [
      {
        ...github,
        errorKind: "rate_limited",
        limitResetsAt: "2026-01-01T09:05:00Z",
      },
    ],
  }}
  play={async ({ canvasElement }) => {
    await expect(words(canvasElement)).toMatch(
      /^GitHub's rate limit is reached\. Showing data from .+, 3h ago\. GitHub is not down\. Its limit resets at .+, and the dashboard retries on its own\.$/,
    );
    await expect(within(canvasElement).queryByRole("link")).toBeNull();
  }}
/>

<!-- An expired sign-in is the reader's to fix (#6954): Sign in, and neither
     Retry nor a status page. -->
<Story
  name="Sign-in expired"
  args={{
    down: [{ ...github, errorKind: "signin_expired" }],
    onsignin: fn(),
  }}
  play={async ({ canvasElement, args }) => {
    const banner = within(canvasElement).getAllByRole("status")[0];
    await expect(words(banner)).toMatch(
      /^GitHub needs you to sign in again\. .*Your sign-in with GitHub has expired or was revoked\. Sign in again\.$/,
    );
    await expect(within(banner).queryByRole("link")).toBeNull();
    await expect(
      within(banner).queryByRole("button", { name: "Retry" }),
    ).toBeNull();
    await userEvent.click(
      within(banner).getByRole("button", { name: "Sign in" }),
    );
    await expect(args.onsignin).toHaveBeenCalled();
  }}
/>

<!-- Forges down together share one sentence. A self-hosted one links no status
     page. -->
<Story
  name="Two forges"
  args={{ down: [forgejo, { ...github, statusPageUrl: undefined }] }}
  play={async ({ canvasElement }) => {
    await expect(words(canvasElement)).toMatch(
      /^GitHub and Forgejo are unreachable\./,
    );
    await expect(within(canvasElement).queryByRole("link")).toBeNull();
  }}
/>

<Story
  name="Starting up, with no rows to date"
  args={{
    down: [{ ...forgejo, staleSince: undefined, startupGap: true }],
  }}
  play={async ({ canvasElement }) => {
    await expect(words(canvasElement)).toBe(
      "Forgejo is starting up. Retrying automatically.",
    );
    await expect(canvasElement.querySelector("[aria-live]")).toBeNull();
  }}
/>

<Story
  name="Reported incident"
  args={{
    down: [
      {
        ...github,
        providerStatus: {
          indicator: "minor" as const,
          incidents: ["Delayed webhooks"],
        },
      },
    ],
  }}
  play={async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector(".unreachable-banner-incident"),
    ).toHaveTextContent("GitHub reports an incident: Delayed webhooks.");
  }}
/>

<Story
  name="Rows marked Earlier data"
  args={{ down: [github], earlier: true }}
  play={async ({ canvasElement }) => {
    await expect(words(canvasElement)).toMatch(
      /Retrying automatically\. Rows marked Earlier data may be an earlier answer/,
    );
  }}
/>

<!-- What the last refresh did (#4977): per path, in plain words, with no guess
     at the cause. -->
<Story
  name="Failure details, open"
  args={{
    down: [
      {
        ...github,
        failure: {
          path: "skipped" as const,
          at: "2026-01-01T09:00:00Z",
          consecutive: 3,
          lastReadAt: since,
          request: "refresh" as const,
        },
      },
    ],
  }}
  play={async ({ canvasElement }) => {
    const banner = within(canvasElement).getAllByRole("status")[0];
    const summary = within(banner).getByText("Details");
    await userEvent.click(summary);
    await expect(summary.closest("details")).toHaveProperty("open", true);
    await expect(banner).toHaveTextContent(
      /GitHub\. The last refresh was skipped because the one before it was still running\. Nothing was asked\./,
    );
    await expect(banner).toHaveTextContent("In a row: 3 refreshes");
    await expect(banner).toHaveTextContent(/Rows last read: .+/);
  }}
/>

<Story
  name="Failure details, never read"
  args={{
    down: [
      {
        ...forgejo,
        staleSince: undefined,
        failure: {
          path: "error" as const,
          at: "2026-01-01T09:00:00Z",
          consecutive: 1,
          request: "querying" as const,
          fault: "dns" as const,
        },
      },
    ],
  }}
  play={async ({ canvasElement }) => {
    await expect(canvasElement).toHaveTextContent("Rows last read: Never");
    await expect(canvasElement).toHaveTextContent("In a row: 1 refresh");
    await expect(canvasElement).toHaveTextContent(
      "Asked: The repositories themselves",
    );
    await expect(canvasElement).toHaveTextContent(
      "How it failed: The name did not resolve",
    );
  }}
/>
