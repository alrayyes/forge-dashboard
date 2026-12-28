<script lang="ts">
  import {
    type InstallationPage,
    type MissingPermission,
    permissionSteps,
  } from "./github-app.js";

  // How to turn the listed permissions on. GitHub has no way to do it for the
  // owner, so each step says where on its pages to go.
  let {
    items,
    pages,
    permissionsUrl,
  }: {
    items: MissingPermission[];
    pages: InstallationPage[];
    // The app's permissions page on GitHub; '' when unknown.
    permissionsUrl: string;
  } = $props();

  const steps = $derived(permissionSteps(items));
</script>

<ol class="steps" aria-label="Steps to turn these on">
  <li>
    {#if permissionsUrl}
      Open the app's permissions page:
      <a
        class="own"
        href={permissionsUrl}
        target="_blank"
        rel="noopener noreferrer"
      >
        App permissions on GitHub (opens in a new tab)
      </a>
    {:else}
      Open the app's settings on GitHub, then Permissions &amp; events.
    {/if}
  </li>
  {#each steps.set as s (s.key)}
    <li>
      Under {s.section} permissions, set {s.label} to {s.level}.
    </li>
  {/each}
  <li>Save changes.</li>
  {#if steps.accept}
    <li>
      {#if pages.length > 0}
        Accept the new permissions on each installation:
        <ul>
          {#each pages as page (page.id)}
            <li>
              {#if page.settingsUrl}
                <a
                  class="own"
                  href={page.settingsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {page.name} (opens in a new tab)
                </a>
              {:else}
                {page.name}
              {/if}
            </li>
          {/each}
        </ul>
      {:else}
        Accept the new permissions where the app is installed.
      {/if}
    </li>
  {/if}
  {#if steps.relink}
    <li>
      Link GitHub again under <a href="/account.html#linked-accounts">
        Account
      </a>. If it is already linked, disconnect it there first, link it, then
      turn sign in with GitHub back on. If Disconnect is locked, add or use a
      passkey first.
    </li>
  {/if}
</ol>

<style>
  /* The second class outranks the list indent of the note around the steps. */
  ol.steps:is(.steps) {
    margin: 8px 0;
    padding-left: 20px;
    overflow-wrap: anywhere;
  }
  li {
    margin-top: 4px;
  }
  ul {
    margin: 0;
    padding-left: 16px;
  }
  /* The accent is under 4.5:1 on the warning fill. */
  a {
    color: var(--ink);
  }
  a.own {
    display: inline-block;
    padding-block: 3px;
  }
  @media (width <= 760px) {
    a.own {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
