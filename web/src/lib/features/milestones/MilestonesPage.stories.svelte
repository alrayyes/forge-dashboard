<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent, waitFor, within } from "storybook/test";
  import { mockFetch } from "../../../../.storybook/mock-fetch";
  import { teachShippedForges } from "../../data/forges-fixture";
  import MilestonesPage from "./MilestonesPage.svelte";
  teachShippedForges();

  const { Story } = defineMeta({
    title: "MilestonesPage",
    component: MilestonesPage,
    parameters: { layout: "fullscreen" },
  });

  // Dates move with the day the story runs, so overdue stays overdue.
  const day = (offset: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };

  const milestone = (over: Record<string, unknown>) => ({
    forge: "github",
    repo: "acme/widgets",
    number: 1,
    title: "v2.1 release",
    description: "Ship the widgets.",
    state: "open",
    dueOn: null,
    openCount: 3,
    closedCount: 4,
    url: "https://github.com/acme/widgets/milestone/1",
    updatedAt: "2026-12-10T10:00:00Z",
    ...over,
  });

  const MILESTONES = [
    milestone({ number: 1, title: "Overdue one", dueOn: day(-8) }),
    milestone({
      number: 2,
      title: "Due soon",
      dueOn: day(3),
      repo: "acme/gadgets",
    }),
    milestone({
      number: 3,
      title: "Done and dusted",
      openCount: 0,
      closedCount: 5,
      description: "",
      forge: "forgejo",
      repo: "acme/tools",
    }),
    milestone({
      number: 4,
      title: "Shipped long ago",
      state: "closed",
      openCount: 0,
      closedCount: 9,
      dueOn: day(-60),
    }),
  ];

  // One page of the list, as GET /api/v1/milestones answers a paged read.
  const onePage = (milestones: unknown[], all: number, filling: boolean) => ({
    milestones,
    forges: [
      { forge: "github", readable: true },
      { forge: "forgejo", readable: true },
    ],
    filling,
    total: milestones.length,
    all,
    page: 1,
    perPage: 25,
    counts: {
      state: { open: 3, closed: 1, all: 4 },
      due: { any: 3, overdue: 1, soon: 1, none: 1 },
      forge:
        all === 0
          ? { all: 0 }
          : { all: milestones.length, github: 2, forgejo: 1 },
    },
  });

  // Canned answers, the first that matches: the server does the filtering.
  const answer = (
    milestones: ReturnType<typeof milestone>[],
    filling = false,
  ) => {
    const all = milestones.length;
    const open = milestones.filter((m) => m.state === "open");
    const route = (match: RegExp, rows: unknown[]) => ({
      match,
      body: onePage(rows, all, filling),
    });
    return [
      route(/\/api\/v1\/milestones\?.*due=overdue/, open.slice(0, 1)),
      route(/\/api\/v1\/milestones\?.*[?&]q=/, []),
      route(/\/api\/v1\/milestones\?/, open),
    ];
  };

  const rows = () => document.querySelectorAll(".mile-row");
</script>

<!-- Open milestones by due date: the overdue one first with its amber edge, the finished one saying all are closed. -->
<Story
  name="Open, by due date"
  beforeEach={() => mockFetch(answer(MILESTONES))}
  play={async () => {
    await waitFor(() => expect(rows().length).toBe(3));
    await expect(rows()[0].getAttribute("data-edge")).toBe("overdue");
    await expect(rows()[2].textContent).toContain("All 5 closed");
  }}
/>

<!-- Closing asks first, in the row, and says how many issues are open. -->
<Story
  name="Asking to close"
  beforeEach={() => mockFetch(answer(MILESTONES))}
  play={async ({ canvas }) => {
    await waitFor(() => expect(rows().length).toBe(3));
    await userEvent.click(
      canvas.getByRole("button", { name: "More actions for Overdue one" }),
    );
    await userEvent.click(
      canvas.getByRole("menuitem", { name: "Close milestone" }),
    );
    await expect(
      canvas.getByRole("group", { name: "Confirm closing Overdue one" }),
    ).toHaveTextContent("3 issues are still open.");
  }}
/>

<!-- The Overdue filter keeps only open milestones past their due date. -->
<Story
  name="Overdue only"
  beforeEach={() => mockFetch(answer(MILESTONES))}
  play={async ({ canvas }) => {
    await waitFor(() => expect(rows().length).toBe(3));
    // On a phone the controls live in the Filters sheet, which sits outside
    // the canvas; on a wide screen they are in the bar.
    const filtersButton = canvas.queryByRole("button", {
      name: "Filters",
    });
    if (filtersButton) await userEvent.click(filtersButton);
    await userEvent.click(
      within(document.body).getByRole("radio", { name: /^Overdue/ }),
    );
    await waitFor(() => expect(rows().length).toBe(1));
  }}
/>

<!-- A search that matches nothing, with the way back. -->
<Story
  name="No match"
  beforeEach={() => mockFetch(answer(MILESTONES))}
  play={async ({ canvas }) => {
    await waitFor(() => expect(rows().length).toBe(3));
    // On a phone the search is in the Filters sheet, so open it, type, and
    // close it again with its result button.
    const filtersButton = canvas.queryByRole("button", { name: "Filters" });
    if (filtersButton) await userEvent.click(filtersButton);
    await userEvent.type(
      within(document.body).getByLabelText("Search milestones"),
      "roadmap",
    );
    if (filtersButton)
      await userEvent.click(
        within(document.body).getByRole("button", { name: /^Show/ }),
      );
    await waitFor(() =>
      expect(
        canvas.getAllByText(/No open milestone matches/).length,
      ).toBeGreaterThan(0),
    );
    await expect(
      canvas.getAllByRole("button", { name: "Clear filters" }).length,
    ).toBeGreaterThan(0);
  }}
/>

<!-- No repository has a milestone yet. -->
<Story
  name="None yet"
  beforeEach={() => mockFetch(answer([]))}
  play={async ({ canvas }) => {
    await waitFor(() =>
      expect(canvas.getByText(/No milestones yet/)).toBeTruthy(),
    );
  }}
/>

<!-- The server is still reading the repositories. -->
<Story
  name="Still reading"
  beforeEach={() => mockFetch(answer(MILESTONES, true))}
  play={async ({ canvas }) => {
    await waitFor(() =>
      expect(canvas.getByText(/Still reading milestones/)).toBeTruthy(),
    );
  }}
/>
