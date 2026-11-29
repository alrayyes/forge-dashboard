<script lang="ts">
  import { tick } from "svelte";
  import type { Schema } from "#lib/data/api.js";
  import { forgejoAppsUrl } from "#lib/setup.js";
  import ConnectionActions from "./ConnectionActions.svelte";
  import ConnectionButton from "./ConnectionButton.svelte";
  import ForgejoAppGuide from "./ForgejoAppGuide.svelte";
  import ForgejoSignIn from "./ForgejoSignIn.svelte";
  import SetupDetailsFailed from "./SetupDetailsFailed.svelte";
  import { startSignIn } from "./start.js";
  import { forgejoStatus } from "./state.js";

  // The sign-in part of Settings → Connections → Forgejo.
  let {
    settings,
    facts,
    factsFailed = false,
    onretry,
    error = "",
  }: {
    settings: Pick<
      Schema<"SettingsResponse">,
      | "forgejoOAuthConfigured"
      | "forgejoOAuthConnected"
      | "forgejoUsername"
      | "forgejoUrl"
      | "forgejoTokenSet"
    >;
    // GET /api/v1/setup, null until it is read.
    facts: Schema<"SetupResponse"> | null;
    factsFailed?: boolean;
    // Reads the setup details again.
    onretry?: () => void | Promise<void>;
    // Why the sign-in this page came back from failed.
    error?: string;
  } = $props();

  let retried = $state(false);
  let failure = $state("");
  let starting = $state(false);
  const problem = $derived(failure || (retried ? "" : error));

  // What was typed, else the address already saved.
  let typed = $state<string | null>(null);
  const address = $derived(
    typed ?? (settings.forgejoUrl || facts?.forgejo.instanceUrl || ""),
  );

  const status = $derived(forgejoStatus(settings));

  let statusLine = $state<HTMLElement>();

  // The button that asked is gone once the details load, which would drop
  // focus on the body.
  async function retry() {
    await onretry?.();
    await tick();
    if (document.activeElement === document.body) statusLine?.focus();
  }

  // No Client ID: the server reuses the one saved for this instance, or its
  // own.
  async function signInAgain() {
    starting = true;
    retried = true;
    failure = "";
    const failed = await startSignIn("forgejo", {
      instanceUrl: settings.forgejoUrl,
      returnTo: "settings",
    });
    if (!failed) return;
    starting = false;
    failure =
      failed.error ??
      "The sign-in could not be started. Nothing was changed. Try again.";
  }
</script>

<!-- Back from the forge may restore this page as it was left, still busy. -->
<svelte:window
  onpageshow={(e) => {
    if (e.persisted) starting = false;
  }}
/>

{#if problem}
  <p class="problem" role="alert" tabindex="-1" {@attach (el) => el.focus()}>
    {problem}
  </p>
{/if}

<p class="connection-status" tabindex="-1" bind:this={statusLine}>
  {status.text}
</p>

{#if status.connected}
  <ConnectionActions>
    <ConnectionButton
      label="Sign in again"
      busyLabel="Signing in…"
      name="Sign in again to Forgejo"
      busy={starting}
      onclick={signInAgain}
    />
  </ConnectionActions>
{:else}
  {#if factsFailed}
    <SetupDetailsFailed forge="Forgejo" onretry={retry} />
  {/if}
  {#if settings.forgejoOAuthConfigured}
    <p>
      This server has its own Forgejo app, so the Client ID can be left empty.
    </p>
  {:else if facts}
    <ForgejoAppGuide
      appsUrl={forgejoAppsUrl(address)}
      redirectUri={facts.forgejo.redirectUri}
      scopes={facts.forgejo.scopes}
      hint="Enter your instance address below to get a link to its applications page."
    />
  {/if}
  <ForgejoSignIn
    idPrefix="forgejo-signin"
    bind:instanceUrl={() => address, (value) => (typed = value)}
    returnTo="settings"
    serverClient={settings.forgejoOAuthConfigured}
    label="Connect Forgejo"
    busyLabel="Connecting…"
    onstart={() => (retried = true)}
  />
{/if}
