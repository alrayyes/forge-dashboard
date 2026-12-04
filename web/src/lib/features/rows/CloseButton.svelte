<!--
@component
The Close of a row, where the server marks it the row's primary action (an
empty pull request). The board says whether it can be asked for, and what a
press does: arm the confirm step, which the board still builds. A locked one
says why, and is a Retry where trying again can help. The button stays
focusable throughout. The confirm step is still built by the board. The details
dialog's footer draws the button too, in a node of its own, from the same offer.
-->
<script lang="ts" module>
  export type CloseOffer =
    | {
        kind: "open";
        /** The id the confirm step's focus handoff and the tests find it by. */
        id: string;
        press(button: HTMLButtonElement): void;
      }
    | {
        kind: "locked";
        /** Why it can't be asked for. */
        reason: string;
        /** Where trying again can help. */
        retry?: () => void;
        /** What happens next: printed, with the reason, beside the button.
         * Empty prints the reason alone; none puts it in a tip. */
        note?: string;
      };
</script>

<script lang="ts">
  let { offer }: { offer: CloseOffer } = $props();

  const reasonId = $props.id();
  const label = "Close pull request";
</script>

<!-- An outlined danger button with the pull-request-closed glyph (#2057): it
     sits in the corner where a dialog's own Close would, and closing a pull
     request can't be undone from the dashboard, so it must not read as a plain
     Close. The glyph is decorative: the name carries the meaning. No whitespace
     between a part and the next, as in the board's. Prettier would add some. -->
<!-- prettier-ignore -->
{#if offer.kind === "open"}<span class="row-action-group close-group"
    ><button
      type="button"
      class="row-action close"
      id={offer.id}
      onclick={(event) => offer.press(event.currentTarget)}
      ><svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        ><circle cx="6" cy="6" r="3" /><circle cx="18" cy="18" r="3" /><path d="M6 9v12" /><path d="m21 3-6 6" /><path d="m21 9-6-6" /><path d="M18 11.5V15" /></svg
      >{label}</button
    ></span
  >{:else if offer.note !== undefined}<span
    class="row-action-locked row-action-locked-visible close-group"
    ><button
      type="button"
      class="row-action"
      aria-describedby={reasonId}
      aria-disabled={offer.retry ? undefined : "true"}
      onclick={offer.retry}
      >{offer.retry ? "Retry" : label}</button
    ><span class="row-action-note" id={reasonId}
      ><span class="row-action-note-reason">{offer.reason}</span
      >{#if offer.note}<span class="row-action-note-next">{offer.note}</span
        >{/if}</span
    ></span
  >{:else}<span class="row-action-locked close-group"
    ><button
      type="button"
      class="row-action"
      aria-describedby={reasonId}
      aria-disabled={offer.retry ? undefined : "true"}
      onclick={offer.retry}
      >{offer.retry ? "Retry" : label}</button
    ><span class="row-action-locked-hint" aria-hidden="true">i</span
    ><span class="row-action-reason" id={reasonId} role="tooltip">{offer.reason}</span
    ></span
  >{/if}
