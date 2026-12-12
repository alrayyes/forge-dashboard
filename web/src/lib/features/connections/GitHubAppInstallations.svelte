<script lang="ts">
  import {
    type InstallationView,
    missingPermissionLines,
  } from "./github-app.js";

  // What each installation of the GitHub App still lacks. An organization
  // holds a permission the app gained later until an owner accepts it, so this
  // can differ from what the app as a whole has.
  let { installations }: { installations: InstallationView[] } = $props();

  const lacking = $derived(
    installations.flatMap(({ id, name, missing }) =>
      missing ? [{ id, name, lines: missingPermissionLines({ missing }) }] : [],
    ),
  );
  const unchecked = $derived(installations.filter((i) => i.missing === null));
</script>

{#if lacking.length > 0}
  <div class="note">
    <p>
      Some installations haven't accepted everything the board needs. Accept the
      new permissions on each one's page on GitHub.
    </p>
    <ul>
      {#each lacking as installation (installation.id)}
        <li>
          <strong>{installation.name}</strong>
          <ul>
            {#each installation.lines as line (line)}
              <li>{line}</li>
            {/each}
          </ul>
        </li>
      {/each}
    </ul>
  </div>
{/if}
{#each unchecked as installation (installation.id)}
  <p class="note">
    {installation.name}: its permissions couldn't be checked, so nothing is
    known about them.
  </p>
{/each}

<style>
  ul {
    margin: 0;
    padding-left: 20px;
  }
  li {
    overflow-wrap: anywhere;
  }
  .note {
    overflow-wrap: anywhere;
  }
</style>
