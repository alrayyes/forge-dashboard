<script lang="ts">
  let {
    forge,
    onretry,
  }: {
    // Both cards can show this, so the button names its own.
    forge: "GitHub" | "Forgejo";
    onretry: () => void;
  } = $props();
</script>

<div class="setup-failed">
  <p class="problem" role="status">The setup details could not be loaded.</p>
  <p>
    <button
      type="button"
      class="btn btn-secondary"
      aria-label={`Try again: ${forge} setup details`}
      onclick={onretry}
    >
      Try again
    </button>
  </p>
</div>
