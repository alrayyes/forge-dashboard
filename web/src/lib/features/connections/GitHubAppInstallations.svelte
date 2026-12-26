<script lang="ts">
  import type { InstallationView } from "./github-app.js";
  import PermissionRows from "./PermissionRows.svelte";
  import WarningNote from "./WarningNote.svelte";

  // What each installation of the GitHub App still lacks. An organization
  // holds a permission the app gained later until an owner accepts it, so this
  // can differ from what the app as a whole has.
  let { installations }: { installations: InstallationView[] } = $props();

  const unchecked = $derived(installations.filter((i) => i.missing === null));
</script>

{#snippet settings(installation: InstallationView)}
  {#if installation.settingsUrl}
    <a
      href={installation.settingsUrl}
      target="_blank"
      rel="noopener noreferrer"
    >
      {installation.name} installation settings on GitHub (opens in a new tab)
    </a>
  {/if}
{/snippet}

<div class="installation-permissions">
  {#each installations as installation (installation.id)}
    {#if installation.missing?.length}
      <WarningNote
        title="Required: {installation.missing
          .length} not accepted on {installation.name}"
      >
        <p>
          The app asks for these, but {installation.name} hasn't accepted them yet.
        </p>
        <PermissionRows items={installation.missing} required />
        {@render settings(installation)}
      </WarningNote>
    {/if}
    {#if installation.optional.length}
      <div class="optional">
        <strong>
          Optional: {installation.optional.length} not accepted on {installation.name}
        </strong>
        <p>Everything else works without these.</p>
        <PermissionRows items={installation.optional} />
        {@render settings(installation)}
      </div>
    {/if}
  {/each}
</div>
{#each unchecked as installation (installation.id)}
  <p class="note">
    {installation.name}: its permissions couldn't be checked, so nothing is
    known about them.
  </p>
{/each}

<style>
  .installation-permissions {
    overflow-wrap: anywhere;
  }
  /* The accent is under 4.5:1 on the warning fill. */
  .installation-permissions :global(.warning-note a) {
    color: var(--ink);
  }
  .optional {
    margin: 0 0 12px;
    padding: 10px 12px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
  }
  .optional p {
    margin: 4px 0 0;
  }
  .note {
    overflow-wrap: anywhere;
  }
  /* A link on a line of its own is a target of its own: at least 24px. */
  a {
    display: inline-block;
    padding-block: 4px;
  }
  @media (max-width: 760px) {
    a {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
