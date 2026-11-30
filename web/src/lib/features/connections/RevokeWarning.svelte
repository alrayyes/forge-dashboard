<script lang="ts">
  // GitHub did not confirm that it revoked the link, on Settings or on the
  // setup page a disconnect ended on. The region is here before it has
  // anything to say, so that what it says is announced.
  let { show }: { show: boolean } = $props();
</script>

<div role="status">
  {#if show}
    <p>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" />
        <path d="M8 7v4M8 4.5v1" stroke="currentColor" stroke-width="1.5" />
      </svg>
      <span>
        The GitHub link was removed, but GitHub did not confirm the revocation.
        Revoke the app yourself under GitHub's Settings, Applications,
        Authorized GitHub Apps.
      </span>
    </p>
  {/if}
</div>

<style>
  p {
    display: flex;
    gap: 8px;
    margin: 0 0 12px;
    padding: 10px 12px;
    border: 1px solid var(--warning);
    border-radius: 8px;
    background: var(--warning-bg);
    color: var(--ink);
  }
  svg {
    flex: none;
    margin-top: 2px;
    color: var(--warning);
  }
</style>
