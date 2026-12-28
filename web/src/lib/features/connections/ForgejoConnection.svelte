<script lang="ts">
  import { tick } from "svelte";
  import type { Schema } from "#lib/data/api.js";
  import { forgejoAppsUrl } from "#lib/setup.js";
  import ForgejoAppGuide from "./ForgejoAppGuide.svelte";
  import ForgejoSignIn from "./ForgejoSignIn.svelte";
  import NotificationsBox from "./NotificationsBox.svelte";
  import SetupDetailsFailed from "./SetupDetailsFailed.svelte";
  import SignInCheck from "./SignInCheck.svelte";
  import WarningNote from "./WarningNote.svelte";
  import { hostOf, type SavedConnection, signInWarnings } from "./state.js";

  // Forgejo's part of Settings → Connections: which instance the board reads,
  // and the first sign-in. The sign-in's controls are the Account page's
  // (#8451).
  let {
    settings,
    facts,
    factsFailed = false,
    onretry,
    error = "",
    blocked = false,
    unsaved = [],
    onpending,
  }: {
    settings: SavedConnection &
      Pick<
        Schema<"SettingsResponse">,
        "forgejoLogin" | "forgejoOAuthNeedsSignIn" | "forgejoNotifications"
      >;
    // GET /api/v1/setup, null until it is read.
    facts: Schema<"SetupResponse"> | null;
    factsFailed?: boolean;
    // Reads the setup details again.
    onretry?: () => void | Promise<void>;
    // Why the sign-in this page came back from failed.
    error?: string;
    // The page is writing, so no sign-in may start.
    blocked?: boolean;
    // The Settings groups holding changes that are not saved.
    unsaved?: string[];
    // Whether something typed in the sign-in fields would be lost by leaving.
    onpending?: (pending: boolean) => void;
  } = $props();

  let retried = $state(false);
  const problem = $derived(retried ? "" : error);

  // What was typed, else what is already saved.
  let typed = $state<string | null>(null);
  const filledIn = $derived(
    settings.forgejoUrl || facts?.forgejo.instanceUrl || "",
  );
  const address = $derived(typed ?? filledIn);
  let typedClientId = $state<string | null>(null);
  const keptClientId = $derived(facts?.forgejo.clientId ?? "");
  const clientId = $derived(typedClientId ?? keptClientId);

  const connected = $derived(settings.forgejoOAuthConnected);
  const host = $derived(
    settings.forgejoUrl ? hostOf(settings.forgejoUrl) : "Forgejo",
  );

  // Only the sign-in form's fields can hold something: signed in, it is gone.
  const pending = $derived.by(() => {
    if (connected) return false;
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
      address,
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
</script>

{#if problem}
  <p class="problem" role="alert" tabindex="-1" {@attach (el) => el.focus()}>
    {problem}
  </p>
{/if}

<p class="connection-status" tabindex="-1" bind:this={statusLine}>
  {#if !connected}
    Not connected.
  {:else if settings.forgejoOAuthNeedsSignIn}
    {host}
  {:else}
    Connected to {host}
  {/if}
</p>

{#if connected}
  {const login = $derived(settings.forgejoLogin)}
  {#if settings.forgejoOAuthNeedsSignIn}
    <WarningNote title="The board can't read Forgejo">
      <p>
        {host} rejected the saved sign-in. Sign in again to start reading it.
      </p>
      {#snippet actions()}
        <p>
          <a class="btn btn-secondary" href="/account.html#linked-accounts">
            Sign in again in Account
          </a>
        </p>
      {/snippet}
    </WarningNote>
  {/if}
  <p>
    {#if settings.forgejoOAuthNeedsSignIn}
      {#if login}
        Linked account: <strong>{login}</strong>.
      {/if}
    {:else if login}
      The board reads it as <strong>{login}</strong>.
    {:else}
      The board reads it with your linked account.
    {/if}
    <a href="/account.html#linked-accounts">
      Manage or disconnect it in Account
    </a>
  </p>
  {#if !settings.forgejoOAuthNeedsSignIn && !settings.forgejoNotifications}
    <NotificationsBox
      title="Optional: mentions, assignments and review requests aren’t shown"
    >
      <p>
        The board can show them under Needs you if it may read your Forgejo
        notifications. Turning that on disconnects Forgejo until you’ve signed
        in again.
      </p>
      <a class="btn btn-secondary" href="/account.html#linked-accounts">
        Turn on in Account
      </a>
    </NotificationsBox>
  {/if}
{:else}
  {#if factsFailed}
    <SetupDetailsFailed forge="Forgejo" onretry={retry} />
  {/if}
  {#if facts}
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
    {blocked}
    confirm={mayLeave}
    label="Connect Forgejo"
    busyLabel="Connecting…"
    onstart={() => (retried = true)}
  />
{/if}

<SignInCheck bind:this={check} forge="forgejo" {warnings} {blocked} />
