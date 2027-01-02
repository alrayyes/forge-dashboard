<!--
@component
What a scheduled run's row says: its repository, schedule, workflow file, runs
by hand, last and next run and failing streak. The Scheduled runs tab draws it
in its row, and Needs you under a line about the schedule. There `line` leaves
out what the line's own sentence already says (#9440).
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { forgeLabelOf } from "#lib/data/forges.js";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { passedByHand } from "#lib/hand-run-pass.js";
  import { ago, formatDateTime } from "#lib/time.svelte.js";
  import ActivityDate from "#lib/ui/ActivityDate.svelte";
  import InfoButton from "#lib/ui/InfoButton.svelte";
  import Marked from "#lib/ui/Marked.svelte";
  import { textMarks } from "#lib/ui/search-marks.js";
  import { scheduleWords } from "./schedule-words.js";
  import {
    beforeMiss,
    handRunLine,
    isOff,
    isWaiting,
    lastRunAt,
    lastRunUntimed,
    notesOf,
    repoHref,
    type ScheduledRow,
    streakOf,
    until,
  } from "./scheduled-runs.js";

  let {
    row,
    now,
    term = "",
    stale = null,
    line,
    cannot = null,
    children,
  }: {
    row: ScheduledRow;
    now: number;
    term?: string;
    stale?: string | null;
    // The kind of Needs you line these facts sit under.
    line?: "failed" | "missed" | "off";
    // Why a rerun can't be asked.
    cannot?: string | null;
    // What the row has to say in a box of its own.
    children?: Snippet;
  } = $props();

  // A line's sentence says what a box or a state note would; only why the
  // workflow can't be run by hand is left for the facts.
  function noteFor() {
    const notes = notesOf(row, forgeLabelOf(row.forge), now);
    if (!line) return notes.line;
    const { runByHand } = row;
    if (runByHand && !runByHand.available && !isOff(row))
      return runByHand.reason ?? null;
    return notes.box ? null : notes.line;
  }

  const words = $derived(scheduleWords(row.schedules));
  const note = $derived(noteFor());
  const last = $derived(isWaiting(row) ? null : lastRunAt(row));
  const streak = $derived(streakOf(row, now));
  const repo = $derived(repoHref(row));
  const byHand = $derived(row.runByHand ? handRunLine(row) : null);
  const passed = $derived(
    row.runByHand && !beforeMiss(row)
      ? null
      : passedByHand(row.lastRunByHand, now),
  );
</script>

<div class="mb-top">
  <span class="mb-name">
    <span class="mb-forge">
      <ForgeMark
        forge={row.forge}
        size={18}
        alone
        label={forgeLabelOf(row.forge)}
      />
    </span>
    {#if repo}
      <a
        class="mb-repo"
        href={repo}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="{row.fullName} (opens in a new tab)"
      >
        <Marked text={row.fullName} ranges={textMarks(row.fullName, term)} />
      </a>
    {:else}
      <span class="mb-repo">
        <Marked text={row.fullName} ranges={textMarks(row.fullName, term)} />
      </span>
    {/if}
  </span>
  {#if stale}
    <span class="mb-chip mb-stale">stale</span>
    <InfoButton label="About stale {row.name} in {row.fullName}">
      {stale}
    </InfoButton>
  {/if}
</div>
<div class="mb-commit">
  <p class="mb-subject">
    <Marked text={row.name} ranges={textMarks(row.name, term)} />
  </p>
  <div class="mb-line">
    <p class={["mb-meta", words.raw && "sched-raw"]}>{words.text}</p>
    <p class="mb-meta mb-sha">
      <Marked text={row.workflow} ranges={textMarks(row.workflow, term)} />
    </p>
  </div>
  {#if note}<p class="mb-meta">{note}</p>{/if}
  {#if cannot}<p class="mb-meta">{cannot}</p>{/if}
  {#if byHand?.at}
    <p class="mb-meta">
      <ActivityDate
        word="run by hand"
        iso={byHand.at}
        age={ago(byHand.at, now)}
        tip={formatDateTime(byHand.at)}
        after=": {byHand.outcome}"
      />
    </p>
  {:else if byHand}
    <p class="mb-meta">run by hand: {byHand.outcome}</p>
  {/if}
  {#if passed}
    <p class="mb-meta">
      {#if passed.url}
        <a
          class="sched-passed"
          href={passed.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {passed.text}
        </a>
      {:else}
        {passed.text}
      {/if}
    </p>
  {/if}
  {@render children?.()}
</div>
<div class="mb-who">
  <!-- A missed line's sentence says when one last ran. -->
  {#if line !== "missed"}
    <p class="mb-meta">
      {#if last}
        <ActivityDate
          word={row.lastRun?.status === "running" ? "started" : "last run"}
          iso={last}
          age={ago(last, now)}
          tip={formatDateTime(last)}
        />
      {:else}
        {lastRunUntimed(row)}
      {/if}
    </p>
  {/if}
  {#if streak}<p class="mb-meta sched-note">{streak}</p>{/if}
  <p class="mb-meta">
    {#if isOff(row)}
      no next run while off
    {:else if row.nextRunAt}
      <ActivityDate
        word="next run"
        iso={row.nextRunAt}
        age={until(row.nextRunAt, now)}
        tip={formatDateTime(row.nextRunAt)}
      />
    {:else}
      next run not known
    {/if}
  </p>
</div>

<style>
  .sched-note {
    color: var(--critical);
    font-weight: 600;
  }
  .sched-raw {
    font-family: var(--mono, ui-monospace, monospace);
  }
  /* A link in the row's words, the same size to hit as the one in Needs you. */
  .sched-passed {
    display: flex;
    align-items: center;
    width: fit-content;
    min-height: 24px;
    color: var(--accent-text);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }
  @media (width <= 760px) {
    .sched-passed {
      min-height: 44px;
    }
  }
</style>
