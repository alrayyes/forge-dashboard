<!--
@component
The tag a closed issue's row carries in a milestone's list: an icon and the word,
so the state never rests on colour alone. The same file dims and strikes the
row's title. No whitespace around it: the row's cells expect none.
-->
<span class="state-tag">
  <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <circle cx="8" cy="8" r="6" /><path d="m5.5 8 1.8 1.8L10.8 6.3" />
  </svg>Closed
</span>

<style>
  /* Words and an icon, so a closed row never rests on colour alone: the tag,
     and the struck title. Above the title's stretched-link overlay. */
  :global(.state-tag):where(*) {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    font-size: 0.625rem;
    line-height: 1.5;
    color: var(--merged);
    background: var(--merged-bg);
  }
  :global(.state-tag svg):where(*) {
    flex: none;
    width: 11px;
    height: 11px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.75;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  :global(.row.is-closed .title-text):where(*),
  :global(.row.is-closed .author):where(*),
  :global(.row.is-closed .repo-name):where(*) {
    color: var(--ink-3);
  }
  :global(.row.is-closed .title-text):where(*) {
    text-decoration: line-through;
    text-decoration-color: var(--ink-3);
  }
  :global(.row.is-closed .title-text .num):where(*) {
    text-decoration: none;
    display: inline-block;
  }
</style>
