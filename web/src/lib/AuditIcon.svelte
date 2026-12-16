<script lang="ts">
  import type { AuditIconName } from "./audit-event-label";

  // The 16px grey outline beside an audit log event's text. Decorative: the
  // label next to it already says what happened.
  let { name }: { name: AuditIconName } = $props();
</script>

<svg
  class="audit-icon"
  viewBox="0 0 16 16"
  width="16"
  height="16"
  aria-hidden="true"
  focusable="false"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  {#if name === "merge"}
    <circle cx="4" cy="3.5" r="1.5" /><circle cx="4" cy="12.5" r="1.5" /><circle
      cx="12"
      cy="9"
      r="1.5"
    />
    <path d="M4 5v6M4 5c0 3 8 1 8 3" />
  {:else if name === "pull-request"}
    <circle cx="4" cy="3.5" r="1.5" /><circle cx="4" cy="12.5" r="1.5" /><circle
      cx="12"
      cy="12.5"
      r="1.5"
    />
    <path d="M4 5v6M12 11V6a2 2 0 0 0-2-2H8.5M10 2.5 8.5 4 10 5.5" />
  {:else if name === "behind"}
    <path d="M8 2v9M4.5 7.5 8 11l3.5-3.5M3 14h10" />
  {:else if name === "play"}
    <circle cx="8" cy="8" r="6" /><path d="m6.5 5.5 4 2.5-4 2.5z" />
  {:else if name === "bot"}
    <rect x="3" y="5.5" width="10" height="7.5" rx="2" /><path
      d="M8 2.5v3M6 9v1M10 9v1"
    />
  {:else if name === "server"}
    <rect x="2.5" y="2.5" width="11" height="4.5" rx="1" /><rect
      x="2.5"
      y="9"
      width="11"
      height="4.5"
      rx="1"
    />
    <path d="M5 4.75h.01M5 11.25h.01" />
  {:else if name === "user"}
    <circle cx="8" cy="5.5" r="2.5" /><path
      d="M3 13.5c0-3 2.2-4.5 5-4.5s5 1.5 5 4.5"
    />
  {:else if name === "code"}
    <path d="m5.5 4.5-3.5 3.5 3.5 3.5M10.5 4.5 14 8l-3.5 3.5" />
  {:else}
    <path d="M2.5 8.5V3a.5.5 0 0 1 .5-.5h5.5l5 5-5.5 5.5z" /><circle
      cx="5.5"
      cy="5.5"
      r=".5"
    />
  {/if}
</svg>

<style>
  .audit-icon {
    color: var(--ink-3);
    flex: none;
  }
</style>
