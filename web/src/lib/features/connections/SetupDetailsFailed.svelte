<script lang="ts">
  let { onretry }: { onretry?: () => void } = $props();
</script>

<p class="problem" role="status">
  The setup details could not be loaded.
  <button type="button" class="btn btn-secondary" onclick={() => onretry?.()}>
    Try again
  </button>
</p>
