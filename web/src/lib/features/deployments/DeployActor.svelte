<!--
@component
Who started a deployment: the picture over the login's initial, so a slow or
broken one is never an empty circle. Not AccountAvatar: sharing it with the
shell costs every page one more script on first load.
-->
<script lang="ts">
  import { avatarSrc, noteImageFailed } from "#lib/ui/avatar.js";
  import type { Deployment } from "./deployments.js";

  let {
    forge,
    actor,
  }: { forge: string; actor: NonNullable<Deployment["actor"]> } = $props();

  let broken = $state<string>();
  const picture = $derived(avatarSrc(forge, actor.avatarUrl));
</script>

<span class="dep-actor">
  <span class="dep-avatar" aria-hidden="true">
    {actor.login.charAt(0).toUpperCase()}
    {#if picture && broken !== picture}
      <img
        src={picture}
        alt=""
        width="22"
        height="22"
        loading="lazy"
        referrerpolicy="no-referrer"
        onerror={() => {
          noteImageFailed(picture);
          broken = picture;
        }}
      />
    {/if}
  </span>
  {actor.login}
</span>

<style>
  .dep-actor {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .dep-avatar {
    position: relative;
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 22px;
    height: 22px;
    overflow: hidden;
    border: 1px solid var(--control-border);
    border-radius: 999px;
    color: var(--ink);
    font-size: 0.75rem;
    font-weight: 500;
    line-height: 1;
  }
  .dep-avatar img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    background: var(--avatar-backing);
  }
</style>
