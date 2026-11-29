<script lang="ts">
  // A button on a connection card. One for all of them, so those side by
  // side are the same size.
  let {
    variant = "secondary",
    label,
    busyLabel,
    busy = false,
    keepFocus = false,
    name,
    onclick,
  }: {
    variant?: "primary" | "secondary";
    label: string;
    busyLabel: string;
    busy?: boolean;
    // A disabled button drops focus, which is wrong for one that stays put.
    keepFocus?: boolean;
    // The accessible name, where the label alone does not say which forge.
    name?: string;
    onclick: () => void;
  } = $props();
</script>

<button
  type="button"
  class={["btn", `btn-${variant}`]}
  aria-label={busy ? undefined : name}
  aria-busy={busy}
  aria-disabled={busy && keepFocus ? "true" : undefined}
  disabled={busy && !keepFocus}
  onclick={() => {
    if (!busy) onclick();
  }}
>
  {busy ? busyLabel : label}
</button>

<style>
  button[aria-disabled="true"] {
    opacity: 0.6;
    cursor: not-allowed;
  }
  @media (width <= 760px) {
    button {
      min-height: var(--tap);
    }
  }
</style>
