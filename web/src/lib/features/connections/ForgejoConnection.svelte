<script lang="ts">
  import { type Snippet, tick } from "svelte";
  import type { Schema } from "#lib/data/api.js";
  import { forgejoAppsUrl } from "#lib/setup.js";
  import ConnectionButton from "./ConnectionButton.svelte";
  import ConnectionDisconnect from "./ConnectionDisconnect.svelte";
  import ConnectionSignInToggle from "./ConnectionSignInToggle.svelte";
  import type { Disconnected } from "./disconnect.js";
  import ForgejoAppGuide from "./ForgejoAppGuide.svelte";
  import ForgejoSignIn from "./ForgejoSignIn.svelte";
  import SetupDetailsFailed from "./SetupDetailsFailed.svelte";
  import SignInCheck from "./SignInCheck.svelte";
  import { startSignIn } from "./start.js";
  import {
    forgejoStatus,
    type SavedConnection,
    signInWarnings,
  } from "./state.js";

  // The sign-in part of Settings → Connections → Forgejo.
  let {
    settings,
    facts,
    factsFailed = false,
    onretry,
    error = "",
    blocked = false,
    unsaved = [],
    onpending,
    onbusy,
    ondisconnected,
  }: {
    settings: SavedConnection &
      Pick<
        Schema<"SettingsResponse">,
        "forgejoLogin" | "forgejoOAuthConfigured" | "forgejoSignInEnabled"
      >;
    // GET /api/v1/setup, null until it is read.
    facts: Schema<"SetupResponse"> | null;
    factsFailed?: boolean;
    // Reads the setup details again.
    onretry?: () => void | Promise<void>;
    // Why the sign-in this page came back from failed.
    error?: string;
    // The page is writing, so no disconnect or sign-in may start.
    blocked?: boolean;
    // The Settings groups holding changes that are not saved.
    unsaved?: string[];
    // Whether something typed in the sign-in fields would be lost by leaving.
    onpending?: (pending: boolean) => void;
    // A disconnect is under way, and then what came of it.
    onbusy?: (busy: boolean) => void;
    ondisconnected?: (result: Disconnected) => void | Promise<void>;
  } = $props();

  let retried = $state(false);
  let failure = $state("");
  let starting = $state(false);
  const problem = $derived(failure || (retried ? "" : error));

  // What was typed, else what is already saved.
  let typed = $state<string | null>(null);
  const filledIn = $derived(
    settings.forgejoUrl || facts?.forgejo.instanceUrl || "",
  );
  const address = $derived(typed ?? filledIn);
  let typedClientId = $state<string | null>(null);
  const keptClientId = $derived(facts?.forgejo.clientId ?? "");
  const clientId = $derived(typedClientId ?? keptClientId);

  const status = $derived(forgejoStatus(settings));

  // Only the sign-in form's fields can hold something: signed in, it is gone.
  const pending = $derived.by(() => {
    if (status.connected) return false;
    const other = typed?.trim();
    const client = typedClientId?.trim();
    return (
      (!!client && client !== keptClientId) || (!!other && other !== filledIn)
    );
  });
  $effect(() => {
    onpending?.(pending);
  });

  let statusLine = $state<HTMLElement>();

  let check = $state<SignInCheck>();
  const warnings = $derived(
    signInWarnings("Forgejo", unsaved, {
      // The address a sign-in from here would send.
      address: status.connected ? settings.forgejoUrl : address,
      choices: facts?.forgejo.choices,
    }),
  );
  // What is stored may have changed since the details were read (#5364).
  const mayLeave = async () => {
    await onretry?.();
    await tick();
    return (await check?.ask()) ?? true;
  };

  // The button that asked is gone once the details load, which would drop
  // focus on the body.
  async function retry() {
    await onretry?.();
    await tick();
    if (document.activeElement === document.body) statusLine?.focus();
  }

  let disconnectError = $state("");
  let disconnecting = $state(false);

  function busyDisconnecting(busy: boolean) {
    disconnecting = busy;
    onbusy?.(busy);
  }

  // The button that disconnected is gone with the connection.
  async function disconnected(result: Disconnected) {
    if (result.kind === "removed") {
      retried = true;
      failure = "";
      typed = null;
      typedClientId = null;
    }
    await ondisconnected?.(result);
    if (result.kind !== "removed") return;
    await tick();
    statusLine?.focus();
  }

  // No Client ID: the server reuses the one saved for this instance, or its
  // own.
  async function signInAgain() {
    if (!(await mayLeave())) return;
    starting = true;
    retried = true;
    failure = "";
    disconnectError = "";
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

<!-- The row of buttons: Sign in again, or the sign-in form's own button. -->
{#snippet actions(connect?: Snippet)}
  <ConnectionDisconnect
    forge="forgejo"
    {settings}
    connected={status.connected}
    bind:error={disconnectError}
    {blocked}
    onbusy={busyDisconnecting}
    ondisconnected={disconnected}
  >
    {#if connect}
      {@render connect()}
    {:else}
      <ConnectionButton
        label="Sign in again"
        busyLabel="Signing in…"
        name="Sign in again to Forgejo"
        busy={starting}
        disabled={blocked}
        onclick={signInAgain}
      />
    {/if}
  </ConnectionDisconnect>
{/snippet}

{#if status.connected}
  <ConnectionSignInToggle
    forge="forgejo"
    enabled={settings.forgejoSignInEnabled}
    blocked={blocked || disconnecting}
  />
  {@render actions()}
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
    bind:clientId={() => clientId, (value) => (typedClientId = value)}
    returnTo="settings"
    serverClient={settings.forgejoOAuthConfigured}
    blocked={blocked || disconnecting}
    confirm={mayLeave}
    label="Connect Forgejo"
    busyLabel="Connecting…"
    onstart={() => {
      retried = true;
      disconnectError = "";
    }}
    {actions}
  />
{/if}

<SignInCheck
  bind:this={check}
  forge="forgejo"
  {warnings}
  blocked={blocked || disconnecting}
/>
