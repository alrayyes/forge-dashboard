<!--
@component
The issue dialog's "Blocked by" section, above the description: the open issues
that stand in this one's way (#8047). Nothing is drawn when none do.
-->
<script lang="ts">
  import type { Schema } from "#lib/data/api.js";
  import DetailsSection from "./DetailsSection.svelte";
  import IssueLinkRow from "./IssueLinkRow.svelte";

  let {
    blockers,
    forge,
    repo,
  }: {
    blockers: readonly Schema<"IssueLink">[];
    forge: string;
    repo: string;
  } = $props();
</script>

{#if blockers.length > 0}
  <DetailsSection heading="Blocked by" section="blocked-by">
    <ul>
      {#each blockers as link (link.repo + "#" + link.number)}
        <li><IssueLinkRow {link} {forge} {repo} /></li>
      {/each}
    </ul>
  </DetailsSection>
{/if}

<style>
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
</style>
