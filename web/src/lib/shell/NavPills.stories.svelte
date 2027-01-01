<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, within } from "storybook/test";
  import type { NavCount } from "../nav-counts.svelte.js";
  import NavPills from "./NavPills.svelte";

  const { Story } = defineMeta({
    title: "NavPills",
    component: NavPills,
    // The pill is aria-hidden and always sits inside the nav link, whose own
    // text names it. The decorator-free story renders it on its own, so each
    // story below wraps it the way the layout does.
  });

  // The pill's children, by the kind class each carries after .nav-count.
  function order(canvasElement: HTMLElement): string[] {
    const pill = canvasElement.querySelector(".nav-pills");
    return [...(pill?.children ?? [])].map(
      (c) => [...c.classList].find((n) => n !== "nav-count") ?? "",
    );
  }
</script>

{#snippet inLink(
  count: NavCount | null,
  extra: { stacked?: boolean; pending?: boolean } = {},
)}
  <nav aria-label="Pages">
    <a href="#pull-requests">Pull requests <NavPills {count} {...extra} /></a>
  </nav>
{/snippet}

<!-- Every outcome at once: total, failed, passed, then the running state. -->
<Story
  asChild
  name="All counts"
  play={async ({ canvasElement }) => {
    const pill = canvasElement.querySelector(".nav-pills") as HTMLElement;
    await expect(pill.getAttribute("aria-hidden")).toBe("true");
    await expect(pill.querySelector(".nav-total")?.textContent).toBe("15");
    await expect(pill.querySelector(".nav-failed")?.textContent?.trim()).toBe(
      "2",
    );
    await expect(pill.querySelector(".nav-passed")?.textContent?.trim()).toBe(
      "10",
    );
    await expect(pill.querySelector(".nav-running")?.textContent?.trim()).toBe(
      "3",
    );
    // Each count carries its glyph, so colour is never alone.
    for (const kind of ["failed", "passed", "running"]) {
      await expect(pill.querySelector(`.nav-${kind} svg`)).not.toBeNull();
    }
  }}
>
  {@render inLink({ total: 15, failed: 2, passed: 10, running: 3 })}
</Story>

<!-- A failure with a check still going (#8599): the cross stays still inside
     a turning arc, open and still with reduced motion. -->
<Story
  asChild
  name="Failing while running"
  play={async ({ canvasElement }) => {
    const failed = canvasElement.querySelector(".nav-failed") as HTMLElement;
    await expect(failed.querySelector(".nav-failed-arc")).not.toBeNull();
    await expect(failed.querySelector("circle")).toBeNull();
  }}
>
  {@render inLink({
    total: 15,
    failed: 2,
    failedRunning: 1,
    passed: 10,
    running: 3,
  })}
</Story>

<!-- Nothing failing: a zero is never drawn. -->
<Story
  asChild
  name="Passing only"
  play={async ({ canvasElement }) => {
    const pill = canvasElement.querySelector(".nav-pills") as HTMLElement;
    await expect(pill.querySelector(".nav-passed")?.textContent?.trim()).toBe(
      "6",
    );
    for (const kind of ["none", "failed", "running"]) {
      await expect(pill.querySelector(`.nav-${kind}`)).toBeNull();
    }
  }}
>
  {@render inLink({ total: 6, failed: 0, passed: 6, running: 0 })}
</Story>

<!-- Branches also counts the ones with no pipeline. -->
<Story
  asChild
  name="Branches with no pipeline"
  play={async ({ canvasElement }) => {
    // Outcomes, the divider, the state, then the branches with no pipeline,
    // which are neither (#1563).
    await expect(order(canvasElement)).toEqual([
      "nav-total",
      "nav-failed",
      "nav-passed",
      "nav-divider",
      "nav-running",
      "nav-none",
    ]);
    await expect(canvasElement.querySelector(".nav-none svg")).not.toBeNull();
  }}
>
  {@render inLink({ total: 9, failed: 1, passed: 6, running: 1, none: 1 })}
</Story>

<!-- A branch held for workflow approval is drawn, so the parts add up to the
     total (#2024). -->
<Story
  asChild
  name="Waiting for approval"
  play={async ({ canvasElement }) => {
    const pill = canvasElement.querySelector(".nav-pills") as HTMLElement;
    await expect(pill.querySelector(".nav-total")?.textContent).toBe("8");
    await expect(pill.querySelector(".nav-awaiting")?.textContent?.trim()).toBe(
      "1",
    );
    await expect(pill.querySelector(".nav-awaiting svg")).not.toBeNull();
    const shown = [...pill.querySelectorAll(".nav-count")].reduce(
      (n, el) => n + Number(el.textContent?.trim()),
      0,
    );
    await expect(shown).toBe(8);
  }}
>
  {@render inLink({
    total: 8,
    failed: 0,
    running: 4,
    passed: 3,
    none: 0,
    awaitingApproval: 1,
  })}
</Story>

<!-- A branch whose only odd job is one nobody can grade is drawn, so the parts
     add up to the total (#4063). -->
<Story
  asChild
  name="Unknown"
  play={async ({ canvasElement }) => {
    const pill = canvasElement.querySelector(".nav-pills") as HTMLElement;
    await expect(pill.querySelector(".nav-unknown")?.textContent?.trim()).toBe(
      "1",
    );
    await expect(pill.querySelector(".nav-unknown svg")).not.toBeNull();
  }}
>
  {@render inLink({ total: 4, failed: 0, running: 1, passed: 2, unknown: 1 })}
</Story>

<!-- A branch whose last run was cancelled is drawn, so the parts add up to the
     total (#3958). -->
<Story
  asChild
  name="Cancelled"
  play={async ({ canvasElement }) => {
    const pill = canvasElement.querySelector(".nav-pills") as HTMLElement;
    await expect(pill.querySelector(".nav-total")?.textContent).toBe("6");
    await expect(
      pill.querySelector(".nav-cancelled")?.textContent?.trim(),
    ).toBe("1");
    await expect(pill.querySelector(".nav-cancelled svg")).not.toBeNull();
    const shown = [...pill.querySelectorAll(".nav-count")].reduce(
      (n, el) => n + Number(el.textContent?.trim()),
      0,
    );
    await expect(shown).toBe(6);
  }}
>
  {@render inLink({ total: 6, failed: 2, passed: 3, cancelled: 1 })}
</Story>

<!-- Nothing in the page: no pill at all. -->
<Story
  asChild
  name="Empty"
  play={async ({ canvasElement }) => {
    await expect(canvasElement.querySelector(".nav-pills")).toBeNull();
  }}
>
  {@render inLink({ total: 0, failed: 0 })}
</Story>

<!-- The first refresh has not finished: a dash, never a 0. -->
<Story
  asChild
  name="First refresh pending"
  play={async ({ canvasElement }) => {
    const pill = canvasElement.querySelector(".nav-pills") as HTMLElement;
    await expect(pill.textContent?.trim()).toBe("–");
    // The dash is hidden from assistive tech: the link keeps its plain name.
    await expect(pill.getAttribute("aria-hidden")).toBe("true");
    await expect(
      within(canvasElement).getByRole("link", { name: /^Pull requests$/ }),
    ).not.toBeNull();
  }}
>
  {@render inLink(null, { pending: true })}
</Story>

<!-- The phone layout stacks the counts under the total. -->
<Story asChild name="Stacked">
  {@render inLink(
    { total: 15, failed: 2, passed: 10, running: 3 },
    { stacked: true },
  )}
</Story>

<!-- Behind the base branch and in conflict (#4656): two glyphs with no
     numbers, the conflict first, so the drawn numbers still add up to the
     total (6 + 2 = 8). -->
<Story
  asChild
  name="Behind and in conflict"
  play={async ({ canvasElement }) => {
    const pill = canvasElement.querySelector(".nav-pills") as HTMLElement;
    await expect(pill.getAttribute("aria-hidden")).toBe("true");
    const markers = [...pill.querySelectorAll(".nav-marker")];
    await expect(markers.map((m) => m.className)).toEqual([
      "nav-marker nav-marker-conflict",
      "nav-marker nav-marker-behind",
    ]);
    for (const marker of markers) {
      // A glyph and no number: colour is never alone.
      await expect(marker.querySelector("svg")).not.toBeNull();
      await expect(marker.textContent?.trim()).toBe("");
    }
  }}
>
  {@render inLink({
    total: 8,
    failed: 2,
    passed: 6,
    behindBase: 1,
    inConflict: 1,
  })}
</Story>

<!-- A leaked secret (#8044): a key before the other markers, a glyph and no
     number, so the drawn numbers still add up to the total. -->
<Story
  asChild
  name="Leaked secret"
  play={async ({ canvasElement }) => {
    const markers = [...canvasElement.querySelectorAll(".nav-marker")];
    await expect(markers.map((m) => m.className)).toEqual([
      "nav-marker nav-marker-secret",
      "nav-marker nav-marker-conflict",
    ]);
    await expect(markers[0].querySelector("svg")).not.toBeNull();
    await expect(markers[0].textContent?.trim()).toBe("");
  }}
>
  {@render inLink({
    total: 8,
    failed: 2,
    passed: 6,
    leakedSecrets: 1,
    inConflict: 1,
  })}
</Story>

<!-- A page with only one of the two draws only that marker. -->
<Story
  asChild
  name="Behind only"
  play={async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll(".nav-marker").length).toBe(1);
    await expect(
      canvasElement.querySelector(".nav-marker-behind"),
    ).not.toBeNull();
  }}
>
  {@render inLink({ total: 3, failed: 0, passed: 3, behindBase: 2 })}
</Story>

<!-- On a phone the markers are cells in the tab's wrapped rows. -->
<Story asChild name="Stacked with markers">
  {@render inLink(
    { total: 8, failed: 2, passed: 6, behindBase: 1, inConflict: 1 },
    { stacked: true },
  )}
</Story>

<!-- Pull requests only waiting for a runner get the hourglass (#7324). The
     glyph must be an outline in the queued ink: left without the check-glyph
     styling it takes the default black fill and reads as a dot (#7371). -->
<Story
  asChild
  name="Queued"
  play={async ({ canvasElement }) => {
    const pill = canvasElement.querySelector(".nav-pills") as HTMLElement;
    await expect(pill.querySelector(".nav-queued")?.textContent?.trim()).toBe(
      "2",
    );
    const glyph = pill.querySelector(".nav-queued svg") as SVGElement;
    const style = getComputedStyle(glyph);
    await expect(style.fill).toBe("none");
    await expect(style.stroke).not.toBe("none");
  }}
>
  {@render inLink({ total: 5, failed: 0, running: 1, passed: 2, queued: 2 })}
</Story>

<!-- One of the queued ones has a job passed: the ring turns (#9047). -->
<Story
  asChild
  name="Queued part way through"
  play={async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector(".nav-queued .check-glyph-spin"),
    ).not.toBeNull();
  }}
>
  {@render inLink({
    total: 5,
    failed: 0,
    running: 1,
    passed: 2,
    queued: 2,
    queuedStarted: 1,
  })}
</Story>
