<!--
@component
What to set on GitHub when entering an app by hand (#5342): every setting, in
the order of the help page, with the board's own three addresses to copy. The
permissions are in the order of docs/set-the-github-app-permissions.md.
-->
<script lang="ts">
  import CopyUrl from "./CopyUrl.svelte";
  import type { AppUrls } from "./github-app.js";
  import { REPOSITORY_PERMISSIONS } from "./manual-steps.js";

  let { urls }: { urls: AppUrls } = $props();
</script>

<p>
  Your app on
  <a
    href="https://github.com/settings/apps"
    target="_blank"
    rel="noopener noreferrer"
  >
    GitHub, Developer settings, GitHub Apps (opens in a new tab)
  </a>
  needs these settings. All fields below are required.
</p>
<ol class="steps">
  <li>
    Homepage URL:
    {#if urls.homepage}<CopyUrl url={urls.homepage} name="homepage URL" />{/if}
  </li>
  <li>
    Callback URL:
    {#if urls.callback}<CopyUrl url={urls.callback} name="callback URL" />{/if}
  </li>
  <li>
    “Expire user authorization tokens”: ticked. “Request user authorization
    (OAuth) during installation”: not ticked. “Enable Device Flow”: not ticked.
  </li>
  <li>
    Setup URL, with “Redirect on update” ticked:
    {#if urls.setup}<CopyUrl url={urls.setup} name="setup URL" />{/if}
  </li>
  <li>
    Webhook: Active ticked and SSL verification on. Enter the homepage URL as
    the webhook URL and leave the secret empty; saving here sets both if the
    webhook box below is ticked. If GitHub cannot reach this board, leave Active
    unticked and untick that box. Subscribe to no events.
  </li>
  <li>
    Repository permissions:
    <details open>
      <summary>Permissions to set</summary>
      <ul>
        {#each REPOSITORY_PERMISSIONS as permission (permission.name)}
          <li>
            <strong>{permission.name}</strong>
            ({permission.level}): {permission.use}
          </li>
        {/each}
      </ul>
      <p class="note">
        Use the Repository permissions list for Webhooks, not the organization
        one. Organization permissions: none. Account permissions: none.
      </p>
    </details>
  </li>
  <li>
    “Where can this GitHub App be installed?”: “Only on this account”. Choose
    “Any account” if the app must be installed on an organization you belong to;
    an organization owner may need to approve it. Anyone can then install it,
    and the board reads only installations your own GitHub account can see.
  </li>
  <li>
    Copy the App ID and Client ID, generate a client secret and a private key,
    and enter them below.
  </li>
</ol>

<style>
  .steps {
    margin: 8px 0 16px;
    padding-left: 22px;
  }
  .steps > li {
    margin-bottom: 8px;
  }
  summary {
    padding-block: 4px;
    cursor: pointer;
    font-weight: 600;
    color: var(--ink);
  }
  details ul {
    margin: 8px 0;
    padding-left: 20px;
  }
  .note {
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  @media (width <= 760px) {
    summary,
    a {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
