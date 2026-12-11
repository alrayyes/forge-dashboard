<script lang="ts">
  // A button on a connection card. One for all of them, so those side by
  // side are the same size.
  let {
    variant = "secondary",
    label,
    busyLabel,
    busy = false,
    disabled = false,
    keepFocus = false,
    name,
    describedby,
    locked = false,
    element = $bindable(),
    onclick,
  }: {
    // "warning" confirms something that takes data away.
    variant?: "primary" | "secondary" | "warning";
    label: string;
    busyLabel: string;
    busy?: boolean;
    disabled?: boolean;
    // A disabled button drops focus, which is wrong for one that stays put.
    keepFocus?: boolean;
    // The accessible name, where the label alone does not say which forge.
    name?: string;
    describedby?: string;
    // Shown but not doing anything: still focusable, its reason linked.
    locked?: boolean;
    element?: HTMLButtonElement;
    onclick: () => void;
  } = $props();
</script>

<button
  bind:this={element}
  type="button"
  class={["btn", variant === "warning" ? "warning" : `btn-${variant}`]}
  aria-label={busy ? undefined : name}
  aria-describedby={describedby}
  aria-busy={busy}
  aria-disabled={locked || (busy && keepFocus) ? "true" : undefined}
  disabled={disabled || (busy && !keepFocus)}
  onclick={(e) => {
    // WebKit leaves a clicked button unfocused, and a question this asks
    // hands focus back to whatever had it.
    e.currentTarget.focus();
    if (!busy && !locked) onclick();
  }}
  onkeydown={(e) => {
    // A held Enter would press this, and then whatever took its place.
    if (e.key === "Enter" && e.repeat) e.preventDefault();
  }}
>
  {busy ? busyLabel : label}
</button>

<style>
  .warning {
    border: 1px solid var(--warning);
    background: var(--warning-bg);
    color: var(--warning);
  }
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
