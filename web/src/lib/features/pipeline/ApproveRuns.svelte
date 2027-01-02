<script module lang="ts">
  import { SvelteMap } from "svelte/reactivity";
  import type { ApproveTarget, HeldRun } from "#lib/approve-run.js";

  type Sent = {
    phase: "sending" | "approved" | "refused";
    run: HeldRun;
    message: string;
  };
  // What happened to each approval, by pull request or branch row and run. It
  // outlives the dialog, so closing and opening it again while a request is on
  // its way doesn't offer the same button.
  const sent = new SvelteMap<string, Sent>();
  const keyOf = (target: ApproveTarget, runId: number) =>
    [target.forge, target.fullName, target.number, runId].join(" ");
</script>

<script lang="ts">
  // "Approve run" for the runs the forge holds and the deployments waiting for
  // review. Approving runs code or deploys it, so every approval is asked about
  // first and pinned to its commit.
  import { onDestroy, tick } from "svelte";
  import { CONFIRM_GUARD_MS } from "#lib/data/confirm-arm.js";
  import {
    approvalCovers,
    approveRun,
    compareUrl,
    heldRuns,
    stillAsked,
    type ApproveOffer,
  } from "#lib/approve-run.js";
  import ExternalLinkIcon from "#lib/ui/ExternalLinkIcon.svelte";
  import type { Check } from "#lib/data/pipeline-checks.js";

  type Props = {
    checks: Check[];
    offer: ApproveOffer;
    // Set on a branch's dialog; the question names it.
    branch: string | undefined;
    forge: string;
    speak: (text: string) => void;
    // Reads the checks again, after an answer either way.
    reread: () => void;
  };
  let { checks, offer, branch, forge, speak, reread }: Props = $props();

  // The runs this dialog sent, by their key: an answer stays here once its run
  // leaves the checks.
  const asked = new SvelteMap<number, string>();
  // Why a question was taken back.
  let withdrawn = $state("");
  // The runs being asked about, as they were when the person asked.
  let question = $state.raw<{ from: string; runs: HeldRun[] } | null>(null);
  let root = $state<HTMLElement>();
  let askedAt = 0;
  let gone = false;
  onDestroy(() => {
    gone = true;
    // A refusal was for the person to read here; it isn't kept for next time.
    for (const key of asked.values()) {
      if (sent.get(key)?.phase === "refused") sent.delete(key);
    }
  });

  // A refusal that stops the rest: the same call would get the same answer.
  const STOPS = new Set(["head_moved", "rate_limited", "permission"]);

  const held = $derived(heldRuns(checks));

  // What was done about what this run waits for now, if anything was.
  function stateOf(run: HeldRun): Sent | undefined {
    const state = sent.get(keyOf(offer, run.runId));
    if (!state) return;
    const current = state.phase === "sending" || approvalCovers(state.run, run);
    return current ? state : undefined;
  }

  const offered = $derived(
    held.filter((r) => (stateOf(r)?.phase ?? "refused") === "refused"),
  );
  // A run that has been approved leaves the checks; what happened to it stays.
  const rows = $derived([
    ...held.map((run) => ({ run, state: stateOf(run) })),
    ...[...asked]
      .filter(([id]) => !held.some((r) => r.runId === id))
      .map(([, key]) => sent.get(key))
      .filter((state) => state !== undefined)
      .map((state) => ({ run: state.run, state })),
  ]);

  // A new list can change what an open question is about. A run that is no
  // longer what was asked is taken out, so a "Yes" never answers for it.
  $effect(() => {
    if (!question) return;
    const still = question.runs.filter((r) => stillAsked(r, held));
    if (still.length === question.runs.length) return;
    const changed = question.runs.filter((r) => !still.includes(r));
    withdrawn = `${joined(changed.map((r) => r.label))} changed while you were asked, so nothing was approved.`;
    speak(withdrawn);
    question = still.length ? { from: question.from, runs: still } : null;
    // A "Yes" already on its way was for the longer question.
    askedAt = Date.now();
    void focusOn(
      still.length ? "[data-approve-yes]" : "[data-approve-withdrawn]",
    );
  });
  // A deployment goes out to real environments, so it is only asked about by
  // itself and never goes with "Approve all".
  const batch = $derived(offered.filter((r) => r.deploymentUrl === undefined));
  const deploymentUrl = $derived(question?.runs[0].deploymentUrl);
  const shas = $derived(
    [...new Set(question?.runs.map((r) => r.headSha))].map((full) => ({
      full,
      short: full.slice(0, 7),
      href: compareUrl(offer.repoUrl, {
        base: offer.base,
        sha: full,
        headOwner: question?.runs.find((r) => r.headSha === full)?.headOwner,
      }),
    })),
  );
  const names = $derived(joined(question?.runs.map((r) => r.label) ?? []));

  function joined(labels: string[]): string {
    if (labels.length < 2) return labels[0] ?? "";
    return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  }

  async function focusOn(selector: string) {
    await tick();
    root?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }

  function ask(from: string, runs: HeldRun[]) {
    question = { from, runs };
    withdrawn = "";
    askedAt = Date.now();
    void focusOn("[data-approve-yes]");
  }

  function notNow() {
    const from = question?.from;
    question = null;
    void focusOn(`[data-approve="${from}"]`);
  }

  function say(
    target: ApproveTarget,
    run: HeldRun,
    phase: Sent["phase"],
    message: string,
  ) {
    sent.set(keyOf(target, run.runId), { phase, run, message });
    // The status line that has the focus is read as it changes; this is for
    // someone who has moved on.
    if (phase !== "sending" && !gone) speak(message);
  }

  async function send(target: ApproveTarget, run: HeldRun): Promise<boolean> {
    try {
      await approveRun(target, run.runId, run.headSha);
    } catch (err) {
      const { code, message } = err as { code?: string; message?: string };
      say(
        target,
        run,
        "refused",
        `Couldn't approve ${run.label}: ${message || "the forge refused."}`,
      );
      return !STOPS.has(code ?? "");
    }
    say(
      target,
      run,
      "approved",
      `${run.label} was approved. Waiting for ${forge} to start it.`,
    );
    return true;
  }

  async function confirm() {
    // The second half of a double-click on the button that asked.
    if (Date.now() - askedAt < CONFIRM_GUARD_MS) return;
    const runs = question?.runs;
    // Cleared before the first await, so a second click finds nothing to send.
    question = null;
    if (!runs) return;
    // Read once: the dialog can close and open on another pull request while
    // the runs are still being sent.
    const { forge: forgeId, fullName, number } = offer;
    const target = { forge: forgeId, fullName, number };
    for (const run of runs) {
      asked.set(run.runId, keyOf(target, run.runId));
      say(target, run, "sending", `Approving ${run.label}…`);
    }
    void focusOn(`[data-approve-status="${runs[0].runId}"]`);
    // The last list seen while the dialog was open.
    let latest = held;
    for (const [i, run] of runs.entries()) {
      if (!gone) latest = held;
      if (!stillAsked(run, latest)) {
        say(target, run, "refused", `${run.label} changed, so it wasn't sent.`);
        continue;
      }
      if (await send(target, run)) continue;
      for (const rest of runs.slice(i + 1))
        say(target, rest, "refused", `${rest.label} wasn't sent.`);
      break;
    }
    if (!gone) reread();
  }
</script>

{#if rows.length}
  <div class="pipeline-approve" data-testid="approve-runs" bind:this={root}>
    {#if !question && batch.length > 1}
      <button
        type="button"
        class="row-action row-action-outlined"
        data-approve="all"
        onclick={() => ask("all", batch)}
      >
        Approve all {batch.length} runs
      </button>
    {/if}
    {#if withdrawn}
      <p class="pipeline-approve-status" data-approve-withdrawn tabindex="-1">
        {withdrawn}
      </p>
    {/if}
    {#each rows as { run, state } (run.runId)}
      {#if state}
        <p
          class={[
            "pipeline-approve-status",
            { refused: state.phase === "refused" },
          ]}
          data-approve-status={run.runId}
          tabindex="-1"
        >
          {state.message}
        </p>
      {/if}
      {#if !question && offered.some((r) => r.runId === run.runId)}
        <button
          type="button"
          class="row-action row-action-outlined"
          data-approve={run.runId}
          onclick={() => ask(String(run.runId), [run])}
        >
          Approve run: {run.label}
        </button>
      {/if}
    {/each}
    {#if question}
      {const several = $derived(question.runs.length > 1)}
      <div
        class="pipeline-approve-confirm"
        role="group"
        aria-label="Confirm approving {names}"
      >
        <p>
          <strong>
            Approve {several ? `${question.runs.length} runs: ` : ""}{names}?
          </strong>
          {#if deploymentUrl !== undefined}
            It deploys to every environment that's waiting for you.
            <a href={deploymentUrl} target="_blank" rel="noopener noreferrer">
              See which on {forge}
              <ExternalLinkIcon />
            </a>
          {:else}
            {several ? "They run" : "It runs"} the code
            {offer.number ? "from this pull request" : `on ${branch}`} at
            {#each shas as sha, i (sha.full)}
              {i ? " and " : ""}<code>{sha.short}</code>{/each}. Check the
            changes first, above all in the workflow files.
            {#each shas as sha (sha.full)}
              <a href={sha.href} target="_blank" rel="noopener noreferrer">
                See the changes <ExternalLinkIcon />
              </a>
            {/each}
          {/if}
        </p>
        <button
          type="button"
          class="row-action confirm"
          data-approve-yes
          onclick={confirm}
        >
          {several
            ? `Yes, approve ${question.runs.length} runs`
            : "Yes, approve run"}
        </button>
        <button
          type="button"
          class="row-action row-action-outlined"
          onclick={notNow}
        >
          Not now
        </button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .pipeline-approve {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    margin-bottom: 12px;
  }
  .pipeline-approve-status {
    margin: 0;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .pipeline-approve-status.refused {
    color: var(--critical);
  }
  .pipeline-approve-confirm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .pipeline-approve-confirm p {
    margin: 0;
    flex-basis: 100%;
    font-size: 0.78125rem;
  }
  .pipeline-approve-confirm a {
    color: var(--accent);
    white-space: nowrap;
  }
</style>
