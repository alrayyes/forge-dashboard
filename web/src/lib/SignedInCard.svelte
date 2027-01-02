<script lang="ts">
  import { avatarSrc, noteImageFailed } from "#lib/ui/avatar.js";
  import type { Schema } from "#lib/data/api.js";
  import {
    FORGE_NAMES,
    pictureOf,
    signedInLine,
  } from "./features/connections/index.js";

  // Who is signed in, and how, on the Account page.
  let {
    user,
    settings,
  }: {
    user: Schema<"SessionUser">;
    settings: Partial<Schema<"SettingsResponse">> | null;
  } = $props();

  const picture = $derived(pictureOf(settings));
  const src = $derived(picture && avatarSrc(picture.forge, picture.url));
  let failed = $state("");
  const initial = $derived(
    (user.displayName || user.username).slice(0, 1).toUpperCase(),
  );
</script>

<div class="card" id="signed-in">
  <h2>Signed in as</h2>
  <div class="who">
    <span class="picture">
      {#if src && src !== failed}
        <img
          {src}
          alt=""
          width="56"
          height="56"
          onerror={() => {
            noteImageFailed(src);
            failed = src;
          }}
        />
      {:else}
        <span aria-hidden="true">{initial}</span>
      {/if}
    </span>
    <div class="words">
      <p class="name">{user.displayName || user.username}</p>
      <p class="line">{signedInLine(user)}</p>
    </div>
  </div>
  <p class="hint">
    {#if picture}
      Your picture comes from your linked {FORGE_NAMES[picture.forge]} account.
    {:else}
      Link a GitHub or Forgejo account to show its picture here.
    {/if}
  </p>
</div>

<style>
  .who {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-bottom: 12px;
  }
  .picture {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 56px;
    height: 56px;
    overflow: hidden;
    border-radius: 50%;
    background: var(--surface-sunken);
    border: 1px solid var(--border-strong);
    font-size: 1.25rem;
    font-weight: 600;
    color: var(--ink);
  }
  .words {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .words p {
    margin: 0;
  }
  .name {
    font-weight: 600;
  }
  .line {
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
</style>
