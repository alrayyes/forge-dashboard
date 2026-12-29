<!--
@component
The mark on a row, or in the details pop-up, that waits on the signed-in
person: a bell and why. A button only where the caller gives it `onpress`, for
a mark that leads somewhere. Draws nothing without a reason.
-->
<script lang="ts">
  import AttrChip from "./ui/AttrChip.svelte";

  let {
    label,
    tone = "amber",
    onpress,
    leadsTo,
  }: {
    label: string | null;
    tone?: "amber" | "red";
    onpress?: () => void;
    /** Where the press leads, for a screen reader, after the words. */
    leadsTo?: string;
  } = $props();
</script>

{#snippet bell()}<svg
    viewBox="0 0 24 24"
    class="needs-bell"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M10.3 21a2 2 0 0 0 3.4 0" /><path
      d="M3.3 15.3A1 1 0 0 0 4 17h16a1 1 0 0 0 .7-1.7C19.4 14 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.4 6-2.7 7.3"
    />
  </svg>{/snippet}

{#if label}<AttrChip
    name={`needs-${tone}`}
    {label}
    glyph={bell}
    more={leadsTo ? `(needs you), ${leadsTo}` : "(needs you)"}
    {onpress}
    popup={false}
  />{/if}

<style>
  /* Words, bell and outline in the state's colour on its own fill.
     web/src/lib/attr-chip-contrast.test.ts holds both to 4.5:1. */
  :global(.attr-chip.needs-amber) {
    color: var(--warning);
    background: var(--warning-bg);
    border-color: var(--warning);
    font-weight: 700;
    white-space: normal;
  }
  :global(.attr-chip.needs-red) {
    color: var(--critical);
    background: var(--critical-bg);
    border-color: var(--critical);
    font-weight: 700;
    white-space: normal;
  }
  .needs-bell {
    width: 12px;
    height: 12px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
