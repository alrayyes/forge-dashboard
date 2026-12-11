<!--
@component
The dashboard's one switch (#6817), for a setting that acts as soon as it is
pressed. The label never changes: the thumb's side and the track say whether it
is on, so colour does not carry it alone, and a screen reader hears the
switch's state. A request out (`busy`) or a setting that cannot apply
(`unavailable`) is `aria-disabled`, not disabled, so the switch stays in the
keyboard order and its reason can be read with it through `aria-describedby`.
The caller owns what a press does and what the state is. Its own attributes
(class, title, data-*, aria-*) go on the button.
-->
<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";

  let {
    label,
    checked,
    busy = false,
    unavailable = false,
    onpress,
    ...rest
  }: {
    label: string;
    checked: boolean;
    /** A request is out: the thumb is a spinner and presses are ignored. */
    busy?: boolean;
    /** The setting cannot apply now. Inert, still focusable. */
    unavailable?: boolean;
    onpress: (button: HTMLButtonElement) => void;
  } & Omit<HTMLButtonAttributes, "onclick" | "type" | "role"> = $props();

  function press(button: HTMLButtonElement) {
    if (busy || unavailable) return;
    onpress(button);
  }
</script>

<!-- The track is the same size off, on and busy, so the control keeps its
     width. The thumb becomes a spinner while a request is out, hidden from the
     name. No whitespace in the label, which is the switch's name. Prettier
     would add some. -->
<!-- prettier-ignore -->
<button
  {...rest}
  type="button"
  role="switch"
  aria-checked={checked}
  aria-busy={busy ? "true" : undefined}
  aria-disabled={busy || unavailable ? "true" : undefined}
  data-busy={busy ? "true" : undefined}
  data-unavailable={unavailable ? "true" : undefined}
  onclick={(event) => press(event.currentTarget)}
  >{label}<span class="row-action-switch" aria-hidden="true"
    ><span class={busy ? "row-action-spinner" : "row-action-thumb"}></span></span
  ></button
>
