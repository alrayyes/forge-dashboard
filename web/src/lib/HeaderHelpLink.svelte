<script lang="ts">
  import HelpIcon from "#lib/HelpIcon.svelte";

  // The header's help icon, beside Settings (#6852). It lives inside the
  // header's .app-nav, which the phone layout hides, so the phone shows Help
  // in its More sheet and the header there stays as it is.
  let { current }: { current: boolean } = $props();
</script>

<a
  class="theme-toggle help-link"
  href="/help"
  aria-label="Help"
  title="Help"
  aria-current={current ? "page" : undefined}
>
  <HelpIcon size={16} />
</a>

<style>
  .help-link {
    text-decoration: none;
  }
</style>
