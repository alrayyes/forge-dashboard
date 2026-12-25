<script lang="ts">
  import {
    type InstallationView,
    missingPermissionLines,
    optionalPermissionLines,
  } from "./github-app.js";

  // What each installation of the GitHub App still lacks. An organization
  // holds a permission the app gained later until an owner accepts it, so this
  // can differ from what the app as a whole has.
  let { installations }: { installations: InstallationView[] } = $props();

  const lacking = $derived(
    installations.flatMap(({ id, name, settingsUrl, missing }) =>
      missing?.length
        ? [
            {
              id,
              name,
              settingsUrl,
              lines: missingPermissionLines({ missing }),
            },
          ]
        : [],
    ),
  );
  // Said apart and quietly: the board works without these.
  const unaccepted = $derived(
    installations.flatMap(({ id, name, settingsUrl, optional }) =>
      optional.length
        ? [
            {
              id,
              name,
              settingsUrl,
              lines: optionalPermissionLines({ optionalMissing: optional }),
            },
          ]
        : [],
    ),
  );
  const unchecked = $derived(installations.filter((i) => i.missing === null));
</script>

{#snippet accounts(list: typeof lacking)}
  <ul>
    {#each list as installation (installation.id)}
      <li>
        <strong>{installation.name}</strong>
        <ul>
          {#each installation.lines as line (line)}
            <li>{line}</li>
          {/each}
        </ul>
        {#if installation.settingsUrl}
          <a
            href={installation.settingsUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            {installation.name} installation settings on GitHub (opens in a new tab)
          </a>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

{#if lacking.length > 0}
  <div class="note">
    <p>
      Some installations haven't accepted everything the board needs. Accept the
      new permissions on each one's page on GitHub.
    </p>
    {@render accounts(lacking)}
  </div>
{/if}
{#if unaccepted.length > 0}
  <div class="note">
    <strong>Optional permissions not accepted</strong>
    {@render accounts(unaccepted)}
    <p>
      The board works without them. To turn one on, accept it on that
      installation's page on GitHub.
    </p>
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
  /* A link on a line of its own is a target of its own: at least 24px. */
  a {
    display: inline-block;
    padding-block: 3px;
  }
  @media (max-width: 760px) {
    a {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
