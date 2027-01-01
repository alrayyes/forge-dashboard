<!--
@component
Why a locked row button is locked (#5883): the reason as the words the button
is described by, and the shared info button beside it that opens the same words
on a tap, Enter or Space. Nothing opens on hover. The words stay in the page
while it is closed, hidden, because a description is read from there; the info
button announces them when it opens. Where the reason is already printed as a
note, this is not drawn at all. No whitespace between the parts, as in the
board's.
-->
<script lang="ts">
  import InfoButton from "#lib/ui/InfoButton.svelte";

  let { id, name, reason }: { id: string; name: string; reason: string } =
    $props();
</script>

<!-- prettier-ignore -->
<span class="row-action-reason-text" {id} hidden>{reason}</span
><InfoButton label="Why {name} is locked" align="end">{reason}</InfoButton>
