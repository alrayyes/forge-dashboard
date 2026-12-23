<!--
@component
The end of a Title cell on the Releases page (#1107): the version being
released, drawn as the Main branches rows draw theirs, a ref chip (#8252) with a
tag and the version, a native button. It opens what a click on the title opens,
the pull request's details. A behind release says so once, in the status cell.
-->
<script lang="ts">
  import RefChip from "#lib/ui/RefChip.svelte";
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

{#if version}<RefChip
    class="release-version"
    icon="tag"
    text="v{version}"
    haspopup
    label="Release v{version}, open details"
    onclick={openRow}
  />{/if}
