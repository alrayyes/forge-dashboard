<script lang="ts">
  import licence from "virtual:licence";
  import TextPage from "#lib/shell/TextPage.svelte";
</script>

<svelte:head>
  <title>Licence — Forge Board</title>
  <meta
    name="description"
    content="The GNU Affero General Public License, version 3, that Forge Board is released under."
  />
</svelte:head>

<TextPage title="Licence" updated="2026-12-19">
  <h2>GNU Affero General Public License</h2>
  <p>
    forge-dashboard is free software under the AGPL-3.0. This is the licence
    text that ships with this build.
  </p>
  <pre class="wrap">{licence}</pre>
</TextPage>
