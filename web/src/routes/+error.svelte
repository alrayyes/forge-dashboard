<script lang="ts">
  import { page } from "$app/state";
  import ErrorPage from "#lib/shell/ErrorPage.svelte";
</script>

<ErrorPage status={page.status} />
