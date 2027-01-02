<!--
@component
A group's heading in a list grouped by repository, forge or milestone, and the
note that follows it. A real heading, so a group is announced as structure. It
has no <style>: its look is global. No whitespace sits between the heading's parts,
which the stylesheet alone spaces.
-->
<script lang="ts">
  import { appHoldsAutoMerge } from "#lib/data/auto-merge-adapter.js";
  import { hostFromUrl, type RepoRef, repoSyncStatus } from "#lib/filters.js";
  import { autoMergeGroupNote } from "#lib/data/forge-copy.js";
  import { textMarks } from "#lib/ui/search-marks.js";
  import Marked from "#lib/ui/Marked.svelte";
  import ForgeBadge from "#lib/ForgeBadge.svelte";
  import { ALL_FIELDS, type RowFields } from "./row-fields.js";
  import type { ListGroup } from "./list-layout.js";
  import type { MilestoneFacts } from "./milestone-groups.js";

  interface Props {
    group: Pick<ListGroup<unknown>, "forge" | "repo" | "name" | "count"> & {
      /** What a milestone's group says, when grouped by milestone. */
      milestone?: MilestoneFacts;
    };
    by: "repo" | "forge" | "milestone";
    /** The group's repository, when the page knows it. */
    info: Partial<Pick<RepoRef, "url" | "hasWebhook">> | undefined;
    /** Whether the list is of pull requests. */
    pulls: boolean;
    /** Whether the list leaves the forge pill out (#5857). */
    fields?: Pick<RowFields, "forge">;
    /** The title search, marked in a milestone's name (#8469). */
    term?: string;
  }

  let {
    group,
    by,
    info,
    pulls,
    fields = ALL_FIELDS,
    term = "",
  }: Props = $props();

  const host = $derived(hostFromUrl(info?.url));
  const sync = $derived(
    info && repoSyncStatus({ hasWebhook: info.hasWebhook ?? false }),
  );
</script>

{#if by === "milestone" && group.milestone}
  {const facts = $derived(group.milestone)}
  <div class="group-heading milestone-heading">
    <h2 class="milestone-name">
      <Marked text={group.name} ranges={textMarks(group.name, term)} />
      {#if facts.closedState}<span class="milestone-closed">Closed</span>{/if}
    </h2>
    <p class="milestone-meta">
      {facts.repos.length === 1
        ? facts.repos[0]
        : `${facts.repos.length} repositories: ${facts.repos.join(", ")}`}
      · {group.count} shown
    </p>
    {#if facts.due}
      <p class={["milestone-due", { overdue: facts.due.overdue }]}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          {#if facts.due.overdue}
            <path d="M12 4l9 16H3zM12 10v4M12 17.5v.01" />
          {:else}
            <path
              d="M7 3v4M17 3v4M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"
            />
          {/if}
        </svg>
        <span>
          {facts.due.text}{facts.datesDiffer ? " · dates differ" : ""}
        </span>
      </p>
    {/if}
    {#if facts.total > 0}
      <div class="milestone-progress">
        <span>{facts.closed} of {facts.total} closed</span>
        <div
          class="milestone-meter"
          role="meter"
          aria-label="Progress of {group.name}"
          aria-valuemin="0"
          aria-valuemax={facts.total}
          aria-valuenow={facts.closed}
          aria-valuetext="{facts.closed} of {facts.total} closed"
        >
          <span style:width="{(facts.closed / facts.total) * 100}%"></span>
        </div>
      </div>
    {/if}
  </div>
{:else}
  <h3 class="group-heading">
    {#if by === "repo"}{#if fields.forge}<ForgeBadge
          forge={group.forge}
        />{/if}{#if host}<span class="group-host">
          {host}
        </span>{/if}<span class="group-name">{group.repo}</span>{#if sync}<span
          class="group-sync {sync.toLowerCase()}"
        >
          {sync}
        </span>{/if}{:else}{group.name}{/if}<span class="group-count">
      {group.count}
    </span>
  </h3>
{/if}
<!-- Where Forge Dashboard does the merging itself, it says so once under each
     of that forge's groups. -->
{#if pulls && appHoldsAutoMerge(group.forge)}
  <p class="group-callout">
    {autoMergeGroupNote(group.forge)}<a href="/help/merge-when-checks-pass">
      How it works
    </a>.
  </p>
{/if}
