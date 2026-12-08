<!--
@component
The end of a Title cell on the Releases page (#1107): the version being
released, and why a behind release needs Update branch from a person. That
note is only there while the server offers the button.
-->
<script lang="ts">
  import { type AllowedAction, findAction } from "#lib/allowed-actions.js";
  import { releaseVersion } from "#lib/ui/release-version.js";

  interface Props {
    item: {
      title: string;
      behind?: boolean;
      allowedActions?: AllowedAction[];
    };
  }

  let { item }: Props = $props();

  const version = $derived(releaseVersion(item.title));
  // Absent or blocked (a conflict), there is nothing to press (#6194).
  const update = $derived(findAction(item, "update_branch"));
  const canUpdate = $derived(!!update && !update.blocked);
  // Said here, not in the markup, where a formatter would wrap it into the
  // page's text.
  const behindNote =
    "Behind the base branch. release-please won't update this pull request until a releasable change lands, so Update branch brings it up to date.";
</script>

{#if version}<span class="release-version mono">
    v{version}
  </span>{/if}{#if item.behind && canUpdate}<p class="release-behind-note">
    {behindNote}
  </p>{/if}

<style>
  /* :global(...):where(*), as in AuthorAndTimes.svelte. Text, so the version
     never relies on colour. */
  :global(.release-version):where(*) {
    font-size: 0.71875rem;
    font-weight: 600;
    color: var(--ink-2);
    background: var(--neutral-bg);
    border-radius: 4px;
    padding: 1px 6px;
    flex: none;
  }

  :global(.release-behind-note):where(*) {
    flex-basis: 100%;
    margin: 2px 0 0;
    font-size: 0.75rem;
    color: var(--ink-2);
  }
</style>
