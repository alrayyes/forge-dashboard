<!--
@component
The end of a Title cell on the Releases page (#1107): the version being
released, drawn as the Main branches rows draw theirs, a tag and the version
underlined, a native button. It opens what a click on the title opens, the
pull request's details. A behind release says so once, in the status cell.
-->
<script lang="ts">
  import AttrIcon from "#lib/ui/AttrIcon.svelte";
  import { releaseVersion } from "#lib/ui/release-version.js";

  let { item }: { item: { title: string } } = $props();

  const version = $derived(releaseVersion(item.title));

  // The title is the row's stretched link; its handler opens the dialog.
  function openRow(event: MouseEvent) {
    const title = (event.currentTarget as HTMLElement)
      .closest(".row")
      ?.querySelector<HTMLElement>(".title");
    title?.click();
  }
</script>

{#if version}<button
    type="button"
    class="release-version mono"
    aria-haspopup="dialog"
    aria-label="Release v{version}, open details"
    onclick={openRow}
  >
    <AttrIcon name="tag" /><span class="release-version-tag">v{version}</span>
  </button>{/if}

<style>
  /* :global(...):where(*), as in AuthorAndTimes.svelte. Text, so the version
     never relies on colour. Above the row's stretched link, like its other
     controls. */
  :global(.release-version):where(*) {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    min-height: 24px;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--ink);
    text-decoration: underline;
  }
  :global(.release-version:focus-visible):where(*) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @media (width <= 760px) {
    :global(.release-version):where(*) {
      min-height: 44px;
    }
  }
</style>
