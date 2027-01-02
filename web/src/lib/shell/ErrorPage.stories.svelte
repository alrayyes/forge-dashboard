<script module lang="ts">
  import { page } from "$app/state";
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent, waitFor, within } from "storybook/test";
  import { dashboardRead } from "../data/dashboard-read.svelte.js";
  import { mockFetch } from "../../../.storybook/mock-fetch";
  import ErrorPage from "./ErrorPage.svelte";

  // ErrorPage embeds Footer, which reads $app/state and /api/version.
  const { Story } = defineMeta({
    title: "ErrorPage",
    component: ErrorPage,
    beforeEach: () => {
      page.url = new URL("/nowhere", "https://dashboard.example.test");
      return mockFetch([
        { match: /\/api\/version/, body: { version: "9.2.9" } },
      ]);
    },
  });

  // The way out is the same on both pages: home, and the main sections.
  async function expectWaysOut(canvasElement: HTMLElement) {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("link", { name: "Back to Main branches" }),
    ).toHaveAttribute("href", "/");
    const next = within(
      canvas.getByRole("navigation", { name: "Where to go next" }),
    );
    await expect(
      next
        .getAllByRole("link")
        .map((a) => [a.textContent, a.getAttribute("href")]),
    ).toEqual([
      ["Pull requests", "/pull-requests.html"],
      ["Releases", "/releases.html"],
      ["Bots", "/bots.html"],
      ["Issues", "/issues.html"],
      ["Insights", "/insights.html"],
      ["Settings", "/settings.html"],
    ]);
  }
</script>

<!-- The address is the problem, so there is no Try again. -->
<Story
  name="Not found"
  args={{ status: 404 }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^Page not found$/,
    );
    await expect(
      canvasElement.querySelector(".error-status"),
    ).toHaveTextContent("404");
    await expectWaysOut(canvasElement);
    await expect(canvas.queryByRole("link", { name: "Try again" })).toBeNull();
  }}
/>

<!-- Trying again reloads the same address, which works with no script. -->
<Story
  name="Server error"
  args={{ status: 500 }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^Something went wrong on our side$/,
    );
    await expect(
      canvasElement.querySelector(".error-status"),
    ).toHaveTextContent("500");
    await expectWaysOut(canvasElement);
    await expect(
      canvas.getByRole("link", { name: "Try again" }),
    ).toHaveAttribute("href", "?");
  }}
/>

<!-- Copy puts the failure's facts on the clipboard (#6937): an allowlist of
     fields, never the page's state. The address's query stays out, and a
     request id is left out because the page has none to read. -->
<Story
  name="Server error copy"
  args={{ status: 500 }}
  beforeEach={() => {
    page.url = new URL(
      "/releases.html?label=private&token=secret",
      "https://dashboard.example.test",
    );
    dashboardRead.lastError = "Couldn't load the dashboard";
    dashboardRead.lastErrorStatus = 502;
    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void written.push(text) },
    });
    (window as unknown as { __written: string[] }).__written = written;
    return () => {
      Reflect.deleteProperty(navigator, "clipboard");
      dashboardRead.lastError = null;
      dashboardRead.lastErrorStatus = 0;
    };
  }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = await canvas.findByRole("button", {
      name: "Copy error details",
    });
    await userEvent.click(button);
    const written = (window as unknown as { __written: string[] }).__written;
    await waitFor(() => expect(written).toHaveLength(1));
    const lines = written[0].split("\n");
    await expect(lines.slice(0, 3)).toEqual([
      "Error 500",
      "Status: 500",
      "Page: /releases.html",
    ]);
    await expect(lines[3]).toMatch(/^Time: \d{4}-\d\d-\d\dT[\d:.]+Z$/);
    await expect(lines[4]).toBe("Failing call: GET /api/v1/dashboard (502)");
    await expect(written[0]).not.toMatch(/private|secret|Request ID/);
    await expect(
      canvas.getByRole("button", { name: "Copied error details" }),
    ).toHaveTextContent("Copied");
  }}
/>

<!-- No read failed: nothing to name, so the text has no Failing call line. -->
<Story
  name="Server error copy, no failed read"
  args={{ status: 500 }}
  beforeEach={() => {
    page.url = new URL("/releases.html", "https://dashboard.example.test");
    dashboardRead.lastError = null;
    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void written.push(text) },
    });
    (window as unknown as { __written: string[] }).__written = written;
    return () => Reflect.deleteProperty(navigator, "clipboard");
  }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Copy error details" }),
    );
    const written = (window as unknown as { __written: string[] }).__written;
    await waitFor(() => expect(written).toHaveLength(1));
    await expect(written[0]).toContain("Page: /releases.html");
    await expect(written[0]).not.toContain("Failing call");
  }}
/>
