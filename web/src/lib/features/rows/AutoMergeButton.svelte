<!--
@component
The auto-merge switch of a row (#6458). Its label never changes: the thumb's
side and the track's fill say whether auto-merge is on, so colour does not carry
it alone, and a screen reader hears the switch's state. It is a setting of the
pull request, so it is not drawn as an action button. The board says what it
reads and makes the request. A pressed one is busy, and ignores more presses,
until the row is drawn again, and its knob is already where it is going. It stays focusable throughout. The details
dialog's footer still builds its own Enable and Cancel.
-->
<script lang="ts" module>
  export type AutoMergeOffer = {
    /** What the switch shows: while the request is out, where it is going. */
    on: boolean;
    /** The request is out. */
    busy: boolean;
    /** Where the forge holds the merge, what turning it off does to it. */
    title?: string;
    /** Why it cannot be used now (a merge is under way). Inert, still focusable. */
    unavailable?: string;
    press(button: HTMLButtonElement): void;
  };
</script>

<script lang="ts">
  let { offer }: { offer: AutoMergeOffer } = $props();

  // The offer last pressed. Each draw brings a new one.
  let pressed = $state.raw<AutoMergeOffer | null>(null);
  const busy = $derived(offer.busy || pressed === offer);
  // The knob goes to its target at once. A pressed offer the board has not yet
  // drawn busy shows the opposite of what it says; one drawn busy already says
  // where it is going.
  const on = $derived(pressed === offer && !offer.busy ? !offer.on : offer.on);

  const tip = $derived(
    [offer.unavailable, offer.title].filter(Boolean).join(" ") || undefined,
  );

  function press(button: HTMLButtonElement) {
    if (busy || offer.unavailable) return;
    pressed = offer;
    offer.press(button);
  }
</script>

<!-- The slot is how the board has focus follow a request into the wait chip and
     back (#3279). It is the control's own, not one the board lent it, so a draw
     leaves it. The track is the same size off, on and busy, so the control keeps
     its width, and the class that lays a waiting row out around it stays. The
     thumb becomes a spinner while a request is out, hidden from the name, and a
     polite line from the board (the feedback line) tells a screen reader what is
     pending. No whitespace in the label, which is the switch's name. Prettier
     would add some. -->
<!-- prettier-ignore -->
<button
  type="button"
  role="switch"
  class="row-action row-action-secondary row-action-toggle row-action-enable"
  data-focus-slot="cancel-auto-merge"
  data-own-focus-slot
  aria-checked={on}
  aria-busy={busy ? "true" : undefined}
  aria-disabled={busy || offer.unavailable ? "true" : undefined}
  data-busy={busy ? "true" : undefined}
  data-unavailable={offer.unavailable ? "true" : undefined}
  title={tip}
  onclick={(event) => press(event.currentTarget)}
  >Auto-merge<span class="row-action-switch" aria-hidden="true"
    ><span class={busy ? "row-action-spinner" : "row-action-thumb"}></span></span
  ></button
>
