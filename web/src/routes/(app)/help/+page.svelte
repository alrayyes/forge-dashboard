<script lang="ts">
  import DocList from "#lib/help/DocList.svelte";
  import { indexGroups } from "#lib/help/docs-list.js";
  import ExternalLinkIcon from "#lib/ui/ExternalLinkIcon.svelte";
  import HelpSearch from "#lib/help/HelpSearch.svelte";
  import type { SearchRecord } from "#lib/help/search.js";
  import TextPage from "#lib/shell/TextPage.svelte";

  // A group shows only once it has a written page.
  const groups = indexGroups();

  // The search records ship in the app and load as the page opens, so a
  // search works with the network gone. The page reads fine without them.
  let records = $state.raw<SearchRecord[] | null>(null);
  $effect(() => {
    void import("virtual:help-search").then((m) => (records = m.default));
  });
</script>

<svelte:head>
  <title>Help — Forge Board</title>
  <meta name="description" content="How to use Forge Board." />
</svelte:head>

{#snippet index()}
  {#if groups.length > 0}<p>Pick what you want to do.</p>{/if}
  {#each groups as group (group.id)}
    <h2>{group.title}</h2>
    <DocList docs={group.docs} />
  {/each}
{/snippet}

<TextPage title="Help">
  <HelpSearch {records}>{@render index()}</HelpSearch>
  <p class="full-docs">
    Looking for more? Read the
    <a
      href="https://github.com/alrayyes/forge-dashboard/tree/main/docs"
      target="_blank"
      rel="noopener noreferrer"
    >
      full documentation<span class="sr-only">
        (opens in a new tab)
      </span><ExternalLinkIcon />
    </a>.
  </p>
</TextPage>
