<script lang="ts">
  import { fromAction } from "svelte/attachments";
  import Crumbs from "#lib/help/Crumbs.svelte";
  import DocList from "#lib/help/DocList.svelte";
  import Outline from "#lib/help/Outline.svelte";
  import Pager from "#lib/help/Pager.svelte";
  import { highlightCode } from "#lib/ui/highlight-dom.js";
  import TextPage from "#lib/shell/TextPage.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  const title = $derived(data.kind === "moved" ? data.title : data.doc.title);
</script>

<svelte:head>
  <title>{title} — Help — Forge Board</title>
  {#if data.kind === "moved"}
    <meta name="robots" content="noindex" />
  {:else}
    <meta name="description" content={data.doc.description} />
  {/if}
</svelte:head>

{#if data.kind === "moved"}
  <TextPage title={data.title}>
    {#snippet crumbs()}<Crumbs title={data.title} />{/snippet}
    <div class="callout">
      <p>This page is now split into shorter ones. Pick what you want to do:</p>
      <DocList docs={data.replacements} />
    </div>
  </TextPage>
{:else}
  {#key data.doc.slug}
    <TextPage title={data.doc.title} titleId={data.titleId ?? undefined}>
      {#snippet crumbs()}<Crumbs title={data.doc.title} />{/snippet}
      {#snippet outline()}<Outline headings={data.headings} />{/snippet}
      {#snippet after()}
        <Pager previous={data.previous} next={data.next} />
      {/snippet}
      <div {@attach fromAction(highlightCode)}>
        <!-- nosemgrep: svelte-at-html -- renderDoc() output of this repo's own docs, read at build time. The shared markdown-it renderer lets only a narrow set of HTML through and shows the rest as text, and docs.test.ts feeds it hostile input. The only markup added is fixed table wrappers, never forge or user text -->
        {@html data.html}
      </div>
    </TextPage>
  {/key}
{/if}
