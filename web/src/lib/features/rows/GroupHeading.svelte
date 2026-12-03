<!--
@component
A group's heading in a list grouped by repository or forge, and the note that
follows it. A real heading, so a group is announced as structure. It has no
<style>: its look is global. No whitespace sits between the heading's parts,
which the stylesheet alone spaces.
-->
<script lang="ts">
  import { appHoldsAutoMerge } from "#lib/auto-merge-adapter.js";
  import { hostFromUrl, type RepoRef, repoSyncStatus } from "#lib/filters.js";
  import { autoMergeGroupNote } from "#lib/forge-copy.js";
  import ForgeBadge from "./ForgeBadge.svelte";
  import type { ListGroup } from "./list-layout.js";

  interface Props {
    group: Pick<ListGroup<unknown>, "forge" | "repo" | "name" | "count">;
    by: "repo" | "forge";
    /** The group's repository, when the page knows it. */
    info: Partial<Pick<RepoRef, "url" | "hasWebhook">> | undefined;
    /** Whether the list is of pull requests. */
    pulls: boolean;
  }

  let { group, by, info, pulls }: Props = $props();

  const host = $derived(hostFromUrl(info?.url));
  const sync = $derived(
    info && repoSyncStatus({ hasWebhook: info.hasWebhook ?? false }),
  );
</script>

<h3 class="group-heading">
  {#if by === "repo"}<ForgeBadge forge={group.forge} />{#if host}<span
        class="group-host"
      >
        {host}
      </span>{/if}<span class="group-name">{group.repo}</span>{#if sync}<span
        class="group-sync {sync.toLowerCase()}"
      >
        {sync}
      </span>{/if}{:else}{group.name}{/if}<span class="group-count">
    {group.count}
  </span>
</h3>
<!-- Forgejo has no auto-merge this app can read, so Forge Dashboard does the
     merging itself, and says so once under each of its groups. -->
{#if pulls && appHoldsAutoMerge(group.forge)}
  <p class="group-callout">
    {autoMergeGroupNote(group.forge)}<a
      href="/settings.html#{group.forge}-auto-merge"
    >
      Settings
    </a>.
  </p>
{/if}
