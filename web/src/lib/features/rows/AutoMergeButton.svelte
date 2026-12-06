<!--
@component
The auto-merge control of a row: Enable auto-merge on a pull request that only
waits, and the Cancel of one that is armed, which trade places in it, so the
focus stays. The board says what it reads and makes the request. A pressed
Enable says Enabling and ignores more presses until the row is drawn again, and
so does a pressed Cancel. The button stays focusable throughout. The details
dialog's footer still builds its own.
-->
<script lang="ts" module>
  export type AutoMergeOffer =
    | {
        kind: "enable";
        /** The request is out. */
        enabling: boolean;
        press(button: HTMLButtonElement): void;
      }
    | {
        kind: "cancel";
        /** What a screen reader hears; the row says Cancel. */
        label: string;
        /** Where the forge holds the merge, what Cancel does to it. */
        title?: string;
        press(): void;
      };
</script>

<script lang="ts">
  let { offer }: { offer: AutoMergeOffer } = $props();

  // The offer last pressed. Each draw brings a new one.
  let pressed = $state.raw<AutoMergeOffer | null>(null);
  const enabling = $derived(
    offer.kind === "enable" && (offer.enabling || pressed === offer),
  );

  function press(button: HTMLButtonElement) {
    if (enabling || pressed === offer) return;
    pressed = offer;
    if (offer.kind === "enable") offer.press(button);
    else offer.press();
  }
</script>

<!-- The slot is how the board has focus follow a request into the wait chip and
     back (#3279). It is the control's own, not one the board lent it, so a draw
     leaves it. -->
<!-- prettier-ignore -->
{#if offer.kind === "enable"}<button
    type="button"
    class="row-action row-action-secondary row-action-enable"
    data-focus-slot="cancel-auto-merge"
    data-own-focus-slot
    aria-label={enabling ? "Enabling auto-merge" : "Enable auto-merge"}
    aria-disabled={enabling ? "true" : undefined}
    onclick={(event) => press(event.currentTarget)}
    >{enabling ? "Enabling…" : "Enable auto-merge"}</button
  >{:else}<button
    type="button"
    class="row-action row-action-secondary"
    data-focus-slot="cancel-auto-merge"
    data-own-focus-slot
    aria-label={offer.label}
    title={offer.title}
    onclick={(event) => press(event.currentTarget)}
    >Cancel</button
  >{/if}
