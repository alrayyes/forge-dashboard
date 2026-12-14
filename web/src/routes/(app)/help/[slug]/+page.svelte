<script lang="ts">
  import Crumbs from "#lib/help/Crumbs.svelte";
  import Outline from "#lib/help/Outline.svelte";
  import Pager from "#lib/help/Pager.svelte";
  import { highlightCode } from "#lib/highlight-dom.js";
  import TextPage from "#lib/TextPage.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>{data.doc.title} — Help — Forge Board</title>
  <meta name="description" content={data.doc.description} />
</svelte:head>

{#key data.doc.slug}
  <TextPage title={data.doc.title} titleId={data.titleId ?? undefined}>
    {#snippet crumbs()}<Crumbs title={data.doc.title} />{/snippet}
    {#snippet outline()}<Outline headings={data.headings} />{/snippet}
    {#snippet after()}
      <Pager previous={data.previous} next={data.next} />
    {/snippet}
    <div use:highlightCode>
      <!-- nosemgrep: svelte-at-html -- renderDoc() output of this repo's own docs, read at build time: the shared markdown-it renderer with raw HTML narrowed to an allow-list, plus fixed table wrappers, never forge or user text -->
      {@html data.html}
    </div>
  </TextPage>
{/key}
