<!--
@component
"Once, now" or keeping on, side by side at the top of a bulk action's confirm.
Once is off where there is nothing to do now. Each label's height is the
app's tap floor (style.css).
-->
<script lang="ts">
  let {
    name,
    choice,
    keepLabel,
    nothing,
    onpick,
  }: {
    name: string;
    /** True to keep, false for once, undefined while neither is chosen. */
    choice: boolean | undefined;
    keepLabel: string;
    /** What there is nothing of to do once, or undefined where there is. */
    nothing?: "update" | "rebase";
    onpick: (keep: boolean) => void;
  } = $props();
</script>

<fieldset class="keep-mode">
  <legend class="sr-only">How often</legend>
  <label>
    <input
      type="radio"
      {name}
      checked={choice === false}
      disabled={nothing !== undefined}
      onchange={() => onpick(false)}
    />
    {nothing ? `Once, now (nothing to ${nothing})` : "Once, now"}
  </label>
  <label>
    <input
      type="radio"
      {name}
      checked={choice === true}
      onchange={() => onpick(true)}
    />
    {keepLabel}
  </label>
</fieldset>

<style>
  :global(.keep-mode):where(*) {
    display: flex;
    flex-wrap: wrap;
    column-gap: 24px;
    margin: 0 0 8px;
    padding: 0;
    border: 0;
  }
  :global(.keep-mode label):where(*) {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    font-size: 0.875rem;
    color: var(--ink);
    cursor: pointer;
  }
  :global(.keep-mode label:has(input:disabled)):where(*) {
    color: var(--ink-2);
    cursor: default;
  }
  :global(.keep-mode input):where(*) {
    width: 18px;
    height: 18px;
    margin: 0;
    accent-color: var(--accent);
  }
  /* The app's theme doesn't set color-scheme, so an unpicked radio stayed
     white in dark. Scoped to these two. */
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"]) .keep-mode input):where(*) {
      color-scheme: dark;
    }
  }
  :global(:root[data-theme="dark"] .keep-mode input):where(*) {
    color-scheme: dark;
  }
  /* Both confirms' refused save, in the red of every other failed action. */
  /* Outranks each dialog's own paragraph colour. */
  :global(dialog p.keep-failed) {
    color: var(--critical);
  }
</style>
