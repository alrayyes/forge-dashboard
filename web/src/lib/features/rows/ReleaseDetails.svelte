<!--
@component
The end of a Title cell on the Releases page (#1107): the version being
released, drawn as the Main branches rows draw theirs, a ref chip (#8252) with a
tag and the version, a native button. It opens what a click on the title opens,
the pull request's details. A behind release says so once, in the status cell.
The package pills of that version follow it (#8182), drawn as the Main
branches rows draw theirs.
-->
<script lang="ts">
  import { packagePills } from "#lib/main-branch-packages.js";
  import { releasePackages } from "#lib/release-packages.svelte.js";
  import PackagePill from "#lib/ui/PackagePill.svelte";
  import RefChip from "#lib/ui/RefChip.svelte";
  import { releaseVersion } from "#lib/ui/release-version.js";

  let { item }: { item: { title: string; forge?: string; repo?: string } } =
    $props();

  const version = $derived(releaseVersion(item.title));
  // The packages published for this version, from the webhooks' list.
  const packages = $derived(
    item.forge && item.repo
      ? packagePills(
          {
            forge: item.forge,
            fullName: item.repo,
            latestRelease: { tag: `v${version}` },
          },
          releasePackages.list,
        )
      : { pills: [], more: 0 },
  );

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
  />{#if packages.pills.length > 0}<span class="release-packages">
      <PackagePill {packages} />
    </span>{/if}{/if}

<style>
  /* Above the row's stretched link, like the version beside it. */
  :global(.release-packages):where(*) {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
  }
</style>
