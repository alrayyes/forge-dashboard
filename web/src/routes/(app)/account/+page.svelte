<script lang="ts">
  import { onMount } from "svelte";
  import type { Schema } from "#lib/data/api.js";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import {
    onlyWayIn,
    onlyWayReason,
    parseSignInReturn,
    type SignInReturn,
  } from "#lib/features/connections/index.js";
  import { PasskeysCard } from "#lib/features/integrations/index.js";
  import LinkedAccounts from "#lib/LinkedAccounts.svelte";
  import LoadingRows from "#lib/ui/LoadingRows.svelte";
  import { keepPicture } from "#lib/session-state.svelte.js";
  import SignedInCard from "#lib/SignedInCard.svelte";
  import CardStyles from "#lib/ui/CardStyles.svelte";

  // Who is signed in and the ways back in (#8449). The cards are each their
  // feature's; this page reads what they share and says when there is only
  // one way in.
  let user = $state<Schema<"SessionUser">>();
  let settings = $state<Schema<"SettingsResponse">>();
  let passkeys = $state<number | null>(null);
  let failed = $state("");
  let userFailed = $state(false);
  let settingsFailed = $state(false);
  let signInReturn = $state<SignInReturn | null>(null);

  // The header draws its picture from what this page holds.
  function keep(next: Schema<"SettingsResponse"> | undefined) {
    if (!next) return;
    settings = next;
    keepPicture(next);
  }

  const onlyWay = $derived(onlyWayIn(passkeys, settings ?? null));

  async function read<T>(path: string): Promise<T | undefined> {
    const res = await fetch(path, { headers: { Accept: "application/json" } });
    if (res.status === 401) {
      goToSignIn();
      return;
    }
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return res.json();
  }

  const couldNotRead = (what: string) => {
    failed = `Could not load ${what}. Reload the page to try again.`;
  };

  onMount(() => {
    // Read once, then dropped, so a reload doesn't repeat an old failure.
    if (window.location.search) {
      signInReturn = parseSignInReturn(window.location.search);
      history.replaceState(history.state, "", window.location.pathname);
    }
    read<Schema<"SessionUser">>("/api/v1/auth/session")
      .then((got) => (user = got))
      .catch(() => {
        userFailed = true;
        couldNotRead("who is signed in");
      });
    read<Schema<"SettingsResponse">>("/api/v1/settings")
      .then(keep)
      .catch(() => {
        settingsFailed = true;
        couldNotRead("the linked accounts");
      });
  });
</script>

<CardStyles />

<svelte:head>
  <title>Account — Forge Board</title>
  <meta
    name="description"
    content="Who is signed in to Forge Board, its passkeys and the linked forge accounts."
  />
</svelte:head>

<div class="account-wrap">
  <h1>Account</h1>
  <p class="problem" role="alert">{failed}</p>
  {#if user}
    <SignedInCard {user} settings={settings ?? null} />
  {:else if !userFailed}
    <div class="card" id="signed-in" aria-busy="true">
      <h2>Signed in as</h2>
      <LoadingRows message="Loading who is signed in…" rows={1} />
    </div>
  {/if}
  <PasskeysCard
    onlyWayReason={onlyWay === "passkey" ? onlyWayReason("passkey") : ""}
    oncount={(count) => (passkeys = count)}
  />
  {#if settings}
    <LinkedAccounts {settings} {onlyWay} {signInReturn} onsettings={keep} />
  {:else if !settingsFailed}
    <div class="card" id="linked-accounts" aria-busy="true">
      <h2>Linked accounts</h2>
      <LoadingRows message="Loading linked accounts…" />
    </div>
  {/if}
</div>

<style>
  .account-wrap {
    max-width: 640px;
    margin: 0 auto;
    padding: 28px 0 64px;
    --card-gap: 18px;
  }
  h1 {
    font-size: 1.1875rem;
    margin: 0 0 22px;
  }
  .problem {
    color: var(--critical);
  }
  .problem:empty {
    margin: 0;
  }
</style>
