<!--
@component
The Update branch of a row. The board says whether it can be asked for, and
makes the request. A pressed one says Queued and ignores more presses until the
row is drawn again. A locked one says why: with its own reason, or described by
the words the row already prints, and as a Retry where trying again can help.
The button stays focusable throughout. The details dialog's footer still builds
its own.
-->
<script lang="ts" module>
  export type UpdateBranchOffer = {
    /** Outlined, in the secondary slot left of the toggle (#5886). */
    secondary?: boolean;
  } & (
    | { kind: "open"; press(button: HTMLButtonElement): void }
    | {
        kind: "locked";
        /** Why it can't be asked for. */
        reason: string;
        /** Where trying again can help. */
        retry?: () => void;
      }
    /** Locked, for a reason the row already says. */
    | { kind: "described"; describedBy: string }
  );
</script>

<script lang="ts">
  let { offer }: { offer: UpdateBranchOffer } = $props();

  const reasonId = $props.id();
  const label = "Update branch";
  const look = $derived(
    offer.secondary ? "row-action row-action-secondary" : "row-action",
  );
  // The offer last pressed. Each draw brings a new one.
  let pressed = $state.raw<UpdateBranchOffer | null>(null);

  function press(button: HTMLButtonElement) {
    if (offer.kind !== "open" || pressed === offer) return;
    pressed = offer;
    offer.press(button);
  }
</script>

<!-- No whitespace between a locked one's parts, as in the board's. Prettier
     would add some. -->
<!-- prettier-ignore -->
{#if offer.kind === "open"}<button
    type="button"
    class={`${look} row-action-update`}
    aria-disabled={pressed === offer ? "true" : undefined}
    onclick={(event) => press(event.currentTarget)}
    >{pressed === offer ? "Queued…" : label}</button
  >{:else if offer.kind === "described"}<span class="row-action-locked"
    ><button type="button" class={look} aria-describedby={offer.describedBy} aria-disabled="true"
      >{label}</button
    ></span
  >{:else}<span class="row-action-locked"
    ><button
      type="button"
      class={look}
      aria-describedby={reasonId}
      aria-disabled={offer.retry ? undefined : "true"}
      onclick={offer.retry}
      >{offer.retry ? "Retry" : label}</button
    ><span class="row-action-locked-hint" aria-hidden="true">i</span
    ><span class="row-action-reason" id={reasonId} role="tooltip">{offer.reason}</span
    ></span
  >{/if}
