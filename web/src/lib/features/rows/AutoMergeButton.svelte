<!--
@component
The auto-merge switch of a row (#6458). Its label never changes: the thumb's
side and the track's fill say whether auto-merge is on, so colour does not carry
it alone, and a screen reader hears the switch's state. It is a setting of the
pull request, so it is not drawn as an action button. The board says what it
reads and makes the request. A pressed one is busy, and ignores more presses,
until the row is drawn again, and its knob is already where it is going. It stays focusable throughout. The widget is
the shared `Switch`. The details dialog's footer still builds its own Enable
and Cancel.
-->
<script lang="ts" module>
  export type AutoMergeOffer = {
    /** What the switch shows: while the request is out, where it is going. */
    on: boolean;
    /** The request is out. */
    busy: boolean;
    /** Where the forge holds the merge, what turning it off does to it. */
    title?: string;
    /** The id of the words that say why it stopped, read with the switch. */
    describedby?: string;
    /** Why it cannot be used now (a merge is under way). Inert, still focusable. */
    unavailable?: string;
    press(button: HTMLButtonElement): void;
  };
</script>

<script lang="ts">
  import Switch from "#lib/ui/Switch.svelte";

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
    pressed = offer;
    offer.press(button);
  }
</script>

<!-- The slot is how the board has focus follow a request into the wait chip and
     back (#3279). It is the control's own, not one the board lent it, so a draw
     leaves it. The class that lays a waiting row out around the switch stays. -->
<Switch
  label="Auto-merge"
  checked={on}
  {busy}
  unavailable={!!offer.unavailable}
  onpress={press}
  class="row-action row-action-secondary row-action-toggle row-action-enable"
  data-focus-slot="cancel-auto-merge"
  data-own-focus-slot=""
  title={tip}
  aria-describedby={offer.describedby}
/>
