<script lang="ts">
  import { initial } from "#lib/shell/account.js";
  import { avatarSrc, noteImageFailed } from "#lib/ui/avatar.js";
  import type { Picture } from "../features/connections/index.js";

  // The person's picture in a circle, else their initial, or a plain figure
  // before the session has answered. Decorative: whatever holds it says the
  // name.
  let {
    name,
    picture = null,
    size = 22,
  }: { name: string; picture?: Picture | null; size?: number } = $props();

  const src = $derived(picture && avatarSrc(picture.forge, picture.url));
  let failed = $state("");
</script>

<span
  class="account-avatar"
  aria-hidden="true"
  style:width="{size}px"
  style:height="{size}px"
>
  {#if src && src !== failed}
    <img
      {src}
      alt=""
      width={size}
      height={size}
      onerror={() => {
        noteImageFailed(src);
        failed = src;
      }}
    />
  {:else if name}
    {initial(name)}
  {:else}
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  {/if}
</span>

<style>
  .account-avatar {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    overflow: hidden;
    border: 1px solid var(--control-border);
    border-radius: 999px;
    color: var(--ink);
    font-size: 0.75rem;
    font-weight: 500;
    line-height: 1;
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
