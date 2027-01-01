<!-- What a board with no forge connected says instead of its list. -->
<div class="no-forge" data-testid="no-forge">
  <p>No repositories are tracked yet.</p>
  <p>
    <a href="/settings.html#connections">Connect GitHub or Forgejo</a> to see yours.
  </p>
</div>

<style>
  .no-forge {
    padding: 28px 16px;
    text-align: center;
    color: var(--ink-2);
    background: var(--surface);
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius);
  }
  .no-forge p {
    margin: 0 0 6px;
    /* At 400% text one word is wider than a phone; break it rather than
       let the block scroll sideways. */
    overflow-wrap: anywhere;
  }
  .no-forge p:last-child {
    margin-bottom: 0;
  }
  .no-forge a {
    color: var(--ink);
    text-decoration: underline;
  }
</style>
