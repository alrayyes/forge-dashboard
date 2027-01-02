<!--
@component
The row's Auto-update switch (#5886), beside Auto-merge. Like it, its label
never changes: the thumb's side and the track's fill say whether it is on, so
colour does not carry it alone. It is a setting of the pull request, saved as
soon as it is pressed, and its knob goes to where it is heading at once; the
board draws the saved state when the write has landed. The widget is the shared
`Switch`, and the details dialog draws the same setting (#6817).
-->
<script lang="ts">
  import type { AutoUpdateOffer } from "#lib/data/offers.js";
  import Switch from "#lib/ui/Switch.svelte";

  let { offer }: { offer: AutoUpdateOffer } = $props();

  // The side last pressed, until the board draws a new offer.
  let pressed = $state.raw<{ offer: AutoUpdateOffer; to: boolean } | null>(
    null,
  );
  const on = $derived(pressed?.offer === offer ? pressed.to : offer.on);

  function press() {
    const to = !on;
    pressed = { offer, to };
    offer.press(to);
  }
</script>

<Switch
  label="Auto-update"
  checked={on}
  unavailable={!!offer.unavailable}
  onpress={press}
  class="row-action row-action-secondary row-action-toggle row-action-auto-update"
  data-focus-slot="auto-update"
  data-own-focus-slot=""
  title={offer.title}
  aria-describedby={offer.describedBy}
/>
