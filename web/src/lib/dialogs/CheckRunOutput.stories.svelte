<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent, waitFor, within } from "storybook/test";
  import { mockFetch } from "../../../.storybook/mock-fetch";
  import CheckRunOutput from "./CheckRunOutput.svelte";
  import {
    registerForgeCapabilities,
    resetForgeCapabilities,
  } from "../data/forges";

  const { Story } = defineMeta({
    title: "CheckRunOutput",
    component: CheckRunOutput,
    args: {
      name: "test / go",
      jobId: 4821,
      repo: { forge: "github", fullName: "alrayyes/forge-dashboard" },
      runUrl: "https://github.com/alrayyes/forge-dashboard/actions/runs/9917",
      forgeName: "GitHub",
    },
  });

  const LOG = [
    "=== RUN   TestStatic_ServerWiring",
    "--- FAIL: TestStatic_ServerWiring (0.02s)",
    "    static_test.go:48: GET /style.css: status 404, want 200",
    "FAIL",
    "FAIL\tgithub.com/alrayyes/forge-dashboard/internal/api\t0.118s",
  ].join("\n");

  const EXCERPT = [
    "    static_test.go:48: GET /style.css: status 404, want 200",
    "FAIL",
  ].join("\n");

  const steps = (from: number, to: number): string[] =>
    Array.from({ length: to - from + 1 }, (_, i) => `step ${from + i}`);
  const LONG_PASS = steps(1, 100).join("\n");
  const LONG_FAILURE = [
    ...steps(1, 49),
    "error: boom",
    ...steps(51, 99),
    "error: again",
  ].join("\n");

  // The first error is in the log's box with the line above it still in view.
  const expectAtError = async (holder: HTMLElement): Promise<void> => {
    await waitFor(() => {
      const log = holder.querySelector(".run-output-text") as HTMLElement;
      const box = log.getBoundingClientRect();
      const rows = log.querySelectorAll(".run-line");
      const above = rows[48].getBoundingClientRect();
      const error = rows[49].getBoundingClientRect();
      expect(above.top).toBeGreaterThanOrEqual(box.top);
      expect(error.bottom).toBeLessThanOrEqual(box.bottom);
    });
    await expect(holder.querySelector(".run-first-error")).toHaveTextContent(
      "First error on line 50. 2 error lines.",
    );
  };

  const view = async (canvasElement: HTMLElement) => {
    await userEvent.click(
      canvasElement.querySelector("button") as HTMLButtonElement,
    );
  };

  const RUN = "https://github.com/alrayyes/forge-dashboard/actions/runs/9917";

  // The link to the job on the forge, as the page draws it beside a note or an
  // error: its words, its name, where it goes and the new-tab mark.
  const expectJobLink = async (
    holder: HTMLElement,
    text: string,
  ): Promise<void> => {
    const link = within(holder).getByRole("link", {
      name: `${text} (opens in a new tab): test / go`,
    });
    await expect(link).toHaveTextContent(text);
    await expect(link).toHaveAttribute("href", RUN);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener");
    await expect(link.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(
      1,
    );
  };

  const errorOf = async (canvasElement: HTMLElement): Promise<HTMLElement> => {
    await view(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelector(".run-output-error")).not.toBeNull(),
    );
    return canvasElement.querySelector(".run-output-error") as HTMLElement;
  };
  // Stands in for the browser's clipboard for one story: `write` reads the item
  // it is given, and the selection copy is refused or allowed as asked.
  // The returned function puts the real ones back.
  const fakeClipboard = (opts: {
    clipboard: boolean;
    selection: boolean;
  }): (() => void) => {
    const realExec = document.execCommand;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: opts.clipboard
        ? {
            // Like the real one, a write fails when its item's text does.
            write: async (items: ClipboardItem[]) => {
              for (const item of items) {
                await (await item.getType("text/plain")).text();
              }
            },
            writeText: async () => {},
          }
        : undefined,
    });
    document.execCommand = () => opts.selection;
    return () => {
      Reflect.deleteProperty(navigator, "clipboard");
      document.execCommand = realExec;
    };
  };

  const copyButton = (canvasElement: HTMLElement): HTMLElement =>
    within(canvasElement).getByRole("button", {
      name: "Copy output: test / go",
    });

  const statusOf = (canvasElement: HTMLElement): HTMLElement =>
    canvasElement.querySelector(".run-output-status") as HTMLElement;
</script>

<!-- Closed: Show output and the link to the forge. -->
<Story
  name="Closed"
  play={async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("button", {
      name: "Show output: test / go",
    });
    await expect(toggle).toHaveTextContent("Show output");
    await expect(toggle).not.toHaveTextContent("Show full output");
  }}
/>

<!-- Closed beside a failure excerpt the row already shows: the press opens the
     full output, so the toggle says so (#4236). The visible words stay inside
     the accessible name, and the width is the one Show output has. -->
<Story
  name="Closed with an excerpt"
  args={{ excerpt: EXCERPT }}
  play={async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("button", {
      name: "Show full output: test / go",
    });
    await expect(toggle).toHaveTextContent(/^Full output$/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle.getBoundingClientRect().height).toBeGreaterThanOrEqual(
      24,
    );
  }}
/>

<!-- Opening it with an excerpt in view reads Hide output, as without one. -->
<Story
  name="Open with an excerpt"
  args={{ excerpt: EXCERPT }}
  beforeEach={() =>
    mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: LOG, truncated: false },
      },
    ])}
  play={async ({ canvasElement }) => {
    await view(canvasElement);
    const toggle = within(canvasElement).getByRole("button", {
      name: "Hide output: test / go",
    });
    await expect(toggle).toHaveTextContent("Hide output");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  }}
/>

<!-- A failed check's excerpt is drawn by the same view as the full output:
     numbered lines, the switches and Expand (#4652). -->
<Story
  name="Excerpt"
  args={{ excerpt: EXCERPT }}
  play={async ({ canvasElement }) => {
    const log = within(canvasElement).getByRole("region", {
      name: "Output excerpt: test / go",
    });
    await expect(
      within(log).getAllByRole("button", { name: /^Copy line \d+$/ }),
    ).toHaveLength(2);
    await expect(
      within(canvasElement).getByLabelText("Wrap lines"),
    ).toBeChecked();
    await expect(
      within(canvasElement).getByRole("button", {
        name: "Open full log: test / go",
      }),
    ).toBeVisible();
    await expect(
      within(canvasElement).queryByRole("button", { name: /^Expand log/ }),
    ).toBeNull();
  }}
/>

<!-- Opening the full output replaces the excerpt in the one view, and the
     switches keep their setting. -->
<Story
  name="Excerpt then full output"
  args={{ excerpt: EXCERPT }}
  beforeEach={() =>
    mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: LOG, truncated: false },
      },
    ])}
  play={async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByLabelText("Wrap lines"));
    await view(canvasElement);
    await waitFor(() =>
      expect(
        within(canvasElement).getByRole("region", {
          name: "Output: test / go",
        }),
      ).toBeVisible(),
    );
    await expect(
      within(canvasElement).getAllByLabelText("Wrap lines"),
    ).toHaveLength(1);
    await expect(
      within(canvasElement).getByLabelText("Wrap lines"),
    ).not.toBeChecked();
  }}
/>

<!-- A check with no job: the excerpt alone, with no toggle. -->
<Story
  name="Excerpt without a job"
  args={{ excerpt: EXCERPT, jobId: undefined }}
  play={async ({ canvasElement }) => {
    await expect(canvasElement.querySelector(".run-toggle")).toBeNull();
    await expect(
      within(canvasElement).getByRole("region", {
        name: "Output excerpt: test / go",
      }),
    ).toBeVisible();
  }}
/>

<!-- The output is being read. -->
<Story
  name="Loading"
  beforeEach={() =>
    mockFetch([{ match: /\/api\/v1\/checks\/log/, hang: true }])}
  play={async ({ canvasElement }) => view(canvasElement)}
/>

<!-- The output of a failed job. -->
<Story
  name="Output shown"
  beforeEach={() =>
    mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: LOG, truncated: false },
      },
    ])}
  play={async ({ canvasElement }) => {
    await view(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelector(".run-output-text")).not.toBeNull(),
    );
  }}
/>

<!-- A long log is cut at the start, and the panel says so. -->
<Story
  name="Output cut"
  beforeEach={() =>
    mockFetch([
      { match: /\/api\/v1\/checks\/log/, body: { text: LOG, truncated: true } },
    ])}
  play={async ({ canvasElement }) => {
    await view(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelector(".run-output-text")).not.toBeNull(),
    );
    const note = canvasElement.querySelector(".run-output-note") as HTMLElement;
    await expect(note).toHaveTextContent(
      "Showing the last 256 KB of this output.",
    );
    await expectJobLink(note, "Open job on GitHub for the rest");
    // A note is small and keeps the ordinary ink; only an error is red.
    await expect(getComputedStyle(note).fontSize).toBe("12px");
    await expect(getComputedStyle(note).color).not.toBe("rgb(197, 47, 55)");
  }}
/>

<!-- The job wrote nothing. -->
<Story
  name="No output"
  beforeEach={() =>
    mockFetch([
      { match: /\/api\/v1\/checks\/log/, body: { text: "", truncated: false } },
    ])}
  play={async ({ canvasElement }) => {
    await view(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelector(".run-output-text")).not.toBeNull(),
    );
  }}
/>

<!-- The signed-in account cannot read the job's output. -->
<Story
  name="Forbidden"
  beforeEach={() =>
    mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        status: 403,
        body: { error: "Resource not accessible" },
      },
    ])}
  play={async ({ canvasElement }) => {
    const error = await errorOf(canvasElement);
    await expect(error).toHaveTextContent(
      "The GitHub credential can't read this output.",
    );
    await expectJobLink(error, "Open job on GitHub");
    // A plain sentence, never the forge's own words.
    await expect(canvasElement).not.toHaveTextContent(
      "Resource not accessible",
    );
    // An error is red and as small as a note.
    await expect(getComputedStyle(error).fontSize).toBe("12px");
    // The red is the danger ink of whichever theme the page is in.
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    await expect(getComputedStyle(error).color).toBe(
      dark ? "rgb(255, 115, 118)" : "rgb(197, 47, 55)",
    );
  }}
/>

<!-- The forge has no output for the job any more. -->
<Story
  name="Expired"
  beforeEach={() =>
    mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        status: 404,
        body: { error: "gone" },
      },
    ])}
  play={async ({ canvasElement }) => {
    const error = await errorOf(canvasElement);
    await expect(error).toHaveTextContent(
      "GitHub has no output for this check. It may have expired.",
    );
    await expectJobLink(error, "Open job on GitHub");
  }}
/>

<!-- A forge that did not answer can be asked again from the message itself,
     without closing the panel and opening it again (#7434). -->
<Story
  name="Failed read, try again"
  beforeEach={() =>
    mockFetch([
      { match: /\/api\/v1\/checks\/log/, status: 500, body: { error: "bad" } },
    ])}
  play={async ({ canvasElement }) => {
    const error = await errorOf(canvasElement);
    await expect(error).toHaveTextContent("didn't answer (500)");
    const retry = within(error).getByRole("button", {
      name: "Try again: test / go",
    });
    await expect(retry.getBoundingClientRect().height).toBeGreaterThanOrEqual(
      44,
    );
    const restore = mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: LOG, truncated: false },
      },
    ]);
    try {
      await userEvent.click(retry);
      // The button leaves with the message: focus goes to the toggle, not the
      // page.
      await expect(
        within(canvasElement).getByRole("button", {
          name: /(Hide|Show) output: test \/ go/,
        }),
      ).toHaveFocus();
      await waitFor(() =>
        expect(canvasElement.querySelector(".run-output-text")).not.toBeNull(),
      );
      await expect(canvasElement.querySelector(".run-output-error")).toBeNull();
    } finally {
      restore();
    }
  }}
/>

<!-- The forge is limiting requests: the sentence stays and there is no job
     link, since the job is fine and waiting is the answer. -->
<Story
  name="Rate limited"
  beforeEach={() =>
    mockFetch([{ match: /\/api\/v1\/checks\/log/, status: 429, body: {} }])}
  play={async ({ canvasElement }) => {
    const error = await errorOf(canvasElement);
    await expect(error).toHaveTextContent("is limiting requests right now");
    await expect(within(error).queryByRole("link")).toBeNull();
  }}
/>

<!-- Copy on a cut log says which part it copied, and where the rest is. -->
<Story
  name="Copy a cut output"
  beforeEach={() => {
    const restore = fakeClipboard({ clipboard: true, selection: true });
    const undo = mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: "tail\n", truncated: true },
      },
    ]);
    return () => {
      restore();
      return undo?.();
    };
  }}
  play={async ({ canvasElement }) => {
    await view(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelector(".run-output-text")).not.toBeNull(),
    );
    await userEvent.click(copyButton(canvasElement));
    await waitFor(() =>
      expect(statusOf(canvasElement)).toHaveTextContent(
        "Copied the last 256 KB of the output, which is all the dashboard keeps. Open the job on GitHub for the rest.",
      ),
    );
  }}
/>

<!-- Copy on an output the job never wrote says nothing was copied. -->
<Story
  name="Copy no output"
  beforeEach={() => {
    const restore = fakeClipboard({ clipboard: true, selection: true });
    const undo = mockFetch([
      { match: /\/api\/v1\/checks\/log/, body: { text: "", truncated: false } },
    ]);
    return () => {
      restore();
      return undo?.();
    };
  }}
  play={async ({ canvasElement }) => {
    await view(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelector(".run-output-text")).not.toBeNull(),
    );
    await userEvent.click(copyButton(canvasElement));
    await waitFor(() =>
      expect(statusOf(canvasElement)).toHaveTextContent("Nothing was copied."),
    );
  }}
/>

<!-- When the browser refuses every way to copy, the output goes into a field
     to copy by hand: it holds the text, has focus, and the line says how. -->
<Story
  name="Copy refused"
  beforeEach={() => {
    const restore = fakeClipboard({ clipboard: false, selection: false });
    const undo = mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: "step 1\nboom: exit 1\n", truncated: false },
      },
    ]);
    return () => {
      restore();
      return undo?.();
    };
  }}
  play={async ({ canvasElement }) => {
    await view(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelector(".run-output-text")).not.toBeNull(),
    );
    await userEvent.click(copyButton(canvasElement));
    const field = await within(canvasElement).findByRole("textbox", {
      name: "Output to copy: test / go",
    });
    await expect(field).toHaveValue("step 1\nboom: exit 1\n");
    await expect(field).toHaveFocus();
    await expect(statusOf(canvasElement)).toHaveTextContent("Cmd+C");
  }}
/>

<!-- The output opens from the keyboard, its line buttons take focus (which is
     what makes it scrollable from the keyboard), and it hides again, which
     removes it. -->
<Story
  name="By keyboard"
  beforeEach={() =>
    mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: "line\n", truncated: false },
      },
    ])}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    canvas.getByRole("button", { name: "Show output: test / go" }).focus();
    await userEvent.keyboard("{Enter}");
    const output = await canvas.findByRole("region", {
      name: "Output: test / go",
    });
    await expect(output).toBeVisible();
    const first = within(output).getByRole("button", { name: "Copy line 1" });
    first.focus();
    await expect(first).toHaveFocus();
    await userEvent.click(
      canvas.getByRole("button", { name: "Hide output: test / go" }),
    );
    await expect(canvas.queryByRole("region")).toBeNull();
  }}
/>

<!-- No repository is named, so Show output is disabled; the forge link stays. -->
<Story name="Show output disabled" args={{ repo: undefined }} />

<!-- A long log opens at its first error, with lines above it in view, and says
     where that is, in the panel and in the wide dialog alike (#6160). -->
<Story
  name="Opens at the first error"
  args={{ run: { status: "completed", conclusion: "failure" } }}
  beforeEach={() =>
    mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: LONG_FAILURE, truncated: false },
      },
    ])}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Open full log: test / go" }),
    );
    const wide = await canvas.findByRole("dialog", { name: "Log: test / go" });
    await expectAtError(wide);
    await userEvent.click(
      within(wide).getByRole("button", { name: "Close log dialog" }),
    );
    await expectAtError(
      canvasElement.querySelector(".run-output") as HTMLElement,
    );
    await expect(
      canvas.getByRole("button", { name: "Open full log: test / go" }),
    ).toHaveFocus();
  }}
/>

<!-- The icon-only job link is the forge's mark itself, in place of the generic
     external-link icon, and keeps its name (#5198). -->
<Story
  name="Job link is the forge mark"
  beforeEach={() => {
    registerForgeCapabilities([
      { forge: "github", capabilities: { brandMark: "github" } },
    ]);
    return resetForgeCapabilities;
  }}
  play={async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link", {
      name: /^Open job on GitHub/,
    });
    await expect(link.querySelector("svg.forge-mark")).not.toBeNull();
  }}
/>

<!-- The wide dialog's run link carries the forge's mark, hidden from a screen
     reader, so its name stays "Open run on GitHub" (#5198). -->
<Story
  name="Wide run link carries the forge mark"
  args={{ run: { status: "completed", conclusion: "failure" } }}
  beforeEach={() => {
    registerForgeCapabilities([
      { forge: "github", capabilities: { brandMark: "github" } },
    ]);
    const restore = mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: LONG_FAILURE, truncated: false },
      },
    ]);
    return () => {
      resetForgeCapabilities();
      restore();
    };
  }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Open full log: test / go" }),
    );
    const wide = await canvas.findByRole("dialog", { name: "Log: test / go" });
    const link = within(wide).getByRole("link", { name: /Open run on GitHub/ });
    await expect(link.querySelector("svg.forge-mark")).not.toBeNull();
  }}
/>

<!-- With no error line it opens at the end, and a passed check keeps Expand. -->
<Story
  name="Opens at the end"
  args={{ run: { status: "completed", conclusion: "success" } }}
  beforeEach={() =>
    mockFetch([
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: LONG_PASS, truncated: false },
      },
    ])}
  play={async ({ canvasElement }) => {
    await view(canvasElement);
    const log = await within(canvasElement).findByRole("region", {
      name: "Output: test / go",
    });
    await waitFor(() =>
      expect(
        log.scrollHeight - log.clientHeight - log.scrollTop,
      ).toBeLessThanOrEqual(1),
    );
    await expect(log.scrollTop).toBeGreaterThan(0);
    await expect(canvasElement.querySelector(".run-first-error")).toBeNull();
    await expect(
      within(canvasElement).getByRole("button", {
        name: "Expand log: test / go",
      }),
    ).toBeVisible();
  }}
/>

<!-- The excerpt box opens at its first error too. -->
<Story
  name="Long excerpt"
  args={{ excerpt: LONG_FAILURE }}
  play={async ({ canvasElement }) => expectAtError(canvasElement)}
/>
