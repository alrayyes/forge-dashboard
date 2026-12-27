<!--
@component
The two steps that turn Forgejo notifications on, on the Account page. Forgejo
adds a permission only to a new connection, so the old access goes first (#8763).
-->
<script lang="ts">
  import { forgejoAppsUrl } from "#lib/setup.js";
  import ConnectionButton from "./ConnectionButton.svelte";
  import NotificationsBox from "./NotificationsBox.svelte";
  import { turnOnForgejoNotifications } from "./notifications.js";

  let {
    instanceUrl,
    busy,
    onsignin,
  }: {
    instanceUrl: string;
    // Step 2 is on its way to Forgejo.
    busy: boolean;
    onsignin: () => void;
  } = $props();

  let failed = $state(false);

  // The server has to know before the access is revoked, so it is told as
  // step 1 is opened.
  async function opened() {
    failed = false;
    failed = !(await turnOnForgejoNotifications());
  }
</script>

<NotificationsBox
  title="Optional: show mentions, assignments and review requests"
  level={4}
>
  <p>
    Forgejo adds a permission only to a new connection, so the board’s access
    has to be removed first. The board stops reading Forgejo at step 1, so do
    step 2 straight away.
  </p>
  <ol>
    <li>
      <span>
        On Forgejo, under Authorized OAuth2 applications, revoke the board’s
        access.
      </span>
      <a
        class="btn btn-secondary"
        href={forgejoAppsUrl(instanceUrl)}
        target="_blank"
        rel="noopener noreferrer"
        onclick={opened}
        onauxclick={opened}
      >
        Open Forgejo’s applications
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path d="M6 3H3v10h10v-3M9 2.5h4.5V7M13 3 7.5 8.5" />
        </svg>
      </a>
      {#if failed}
        <p class="problem" role="alert">
          The board couldn’t save that you’re turning this on. Open the link
          again before you revoke.
        </p>
      {/if}
    </li>
    <li>
      <span>
        Come back here and sign in again. Forgejo asks if the board may read
        your notifications.
      </span>
      <ConnectionButton
        label="Sign in again"
        busyLabel="Signing in…"
        {busy}
        onclick={onsignin}
      />
    </li>
  </ol>
</NotificationsBox>

<style>
  ol {
    padding-inline-start: 1.2rem;
  }
  li + li {
    margin-top: 12px;
  }
  li > span {
    display: block;
    margin-bottom: 8px;
    color: var(--ink);
  }
  a {
    gap: 6px;
  }
  svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
