<script lang="ts">
  import type { Snippet } from "svelte";

  // The ARIA tabs pattern (#7472): two or more views of one subject, a
  // tablist above one panel. The selected tab is the only one in the tab
  // order; Left and Right (wrapping), Home and End move focus and select, and
  // Tab moves on into the panel. The selected tab also has an underline bar and
  // bold type, so colour is never the only sign of it. The page owns which
  // tab is selected; this draws it and reports a choice.
  let {
    label,
    tabs,
    selected,
    onselect,
    panel,
  }: {
    label: string;
    tabs: { id: string; label: string }[];
    selected: string;
    onselect: (id: string) => void;
    panel: Snippet<[string]>;
  } = $props();

  const uid = $props.id();
  const tabId = (id: string) => `${uid}-tab-${id}`;
  const panelId = `${uid}-panel`;

  function onkeydown(event: KeyboardEvent, index: number) {
    let next = -1;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft")
      next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    event.preventDefault();
    document.getElementById(tabId(tabs[next].id))?.focus();
    onselect(tabs[next].id);
  }
</script>

<div class="tabs">
  <div class="tablist" role="tablist" aria-label={label}>
    {#each tabs as tab, index (tab.id)}
      <button
        type="button"
        role="tab"
        class="tab"
        id={tabId(tab.id)}
        aria-selected={tab.id === selected}
        aria-controls={tab.id === selected ? panelId : undefined}
        tabindex={tab.id === selected ? 0 : -1}
        onclick={() => onselect(tab.id)}
        onkeydown={(e) => onkeydown(e, index)}
      >
        {tab.label}
      </button>
    {/each}
  </div>
  <div
    class="tabpanel"
    role="tabpanel"
    id={panelId}
    aria-labelledby={tabId(selected)}
    tabindex="0"
  >
    {@render panel(selected)}
  </div>
</div>

<style>
  .tablist {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--border);
    overflow-x: auto;
    overflow-y: hidden;
  }
  .tab {
    flex: none;
    min-height: var(--tap, 44px);
    padding: 0 14px;
    font: inherit;
    font-size: 0.875rem;
    color: var(--ink-2);
    background: none;
    border: 0;
    border-bottom: 3px solid transparent;
    margin-bottom: -1px;
    cursor: pointer;
    white-space: nowrap;
  }
  .tab:hover {
    color: var(--ink);
  }
  .tab[aria-selected="true"] {
    color: var(--accent-text);
    font-weight: 700;
    border-bottom-color: var(--accent);
  }
  .tab:focus-visible,
  .tabpanel:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
    border-radius: 6px;
  }
  @media (forced-colors: active) {
    .tab[aria-selected="true"] {
      border-bottom-color: Highlight;
    }
  }
</style>
