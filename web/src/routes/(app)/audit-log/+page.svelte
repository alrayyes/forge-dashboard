<script lang="ts">
  import { AuditLog } from "#lib/features/audit-log/index.js";
</script>

<svelte:head>
  <title>Audit log — Forge Board</title>
  <meta
    name="description"
    content="What the server did, newest first: the merges, closes, re-runs and other actions it took on your forges."
  />
</svelte:head>

<AuditLog />
