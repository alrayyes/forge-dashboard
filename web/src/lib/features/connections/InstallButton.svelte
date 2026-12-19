<script lang="ts">
  // The solid button that leaves for the App's page on GitHub, in this tab so
  // that the note which brings the person back lives in it (#7358).
  let {
    url,
    label,
    onfollow,
  }: {
    url: string;
    label: string;
    onfollow: (e: MouseEvent) => void;
  } = $props();
</script>

<p>
  <a
    class="btn btn-primary install-button"
    href={url}
    rel="external"
    onclick={onfollow}
  >
    {label} <span aria-hidden="true">→</span>
  </a>
</p>

<style>
  /* Over the card's own link colour, which would hide the label. */
  p a.install-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 36px;
    padding: 8px 14px;
    border-radius: 8px;
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 600;
    text-decoration: none;
  }
  @media (width <= 760px) {
    p a.install-button {
      box-sizing: border-box;
      width: 100%;
      min-height: var(--tap);
    }
  }
</style>
