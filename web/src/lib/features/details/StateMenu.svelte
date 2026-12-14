<script lang="ts">
  // The state pill as a menu button: what can be done about the state sits
  // behind the pill that names it (#7278).
  import { tick } from "svelte";
  import type { StateMenu } from "#lib/issue-dialog-actions.js";

  let { menu }: { menu: StateMenu } = $props();

  const listId = $props.id();
  let open = $state(false);
  let root = $state<HTMLElement>();
  let pill = $state<HTMLButtonElement>();

  const items = () => [
    ...(root?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
  ];

  async function show() {
    open = true;
    await tick();
    items()[0]?.focus();
  }

  function close() {
    open = false;
    pill?.focus();
  }

  function onKeydown(event: KeyboardEvent) {
    if (!open) return;
    // Kept from the dialog, which would close on the same press.
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[(at + step + all.length) % all.length]?.focus();
  }

  function onFocusout(event: FocusEvent) {
    if (!root?.contains(event.relatedTarget as Node | null)) open = false;
  }
</script>

<div
  class="state-menu"
  bind:this={root}
  onkeydown={onKeydown}
  onfocusout={onFocusout}
  role="presentation"
>
  <button
    type="button"
    class="state-menu-pill"
    id="details-state-pill"
    bind:this={pill}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={open ? listId : undefined}
    onclick={() => (open ? close() : void show())}
  >
    {menu.label}<span class="sr-only">, change state</span>
    <span aria-hidden="true">&#9662;</span>
  </button>
  {#if open}
    <div class="state-menu-list" id={listId} role="menu" aria-label="State">
      {#each menu.items as item (item.id)}
        <button
          type="button"
          role="menuitem"
          id={item.id}
          tabindex="-1"
          onclick={() => {
            close();
            item.run();
          }}
        >
          {item.label}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .state-menu {
    position: relative;
  }
  .state-menu-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 24px;
    min-height: 24px;
    padding: 1px 8px;
    font: inherit;
    font-size: 0.6875rem;
    font-weight: 500;
    border: 1px solid var(--control-border);
    border-radius: 6px;
    background: transparent;
    color: var(--ink-2);
    cursor: pointer;
  }
  .state-menu-pill:hover {
    color: var(--ink);
  }
  .state-menu-list {
    position: absolute;
    z-index: 2;
    top: calc(100% + 4px);
    left: 0;
    display: flex;
    flex-direction: column;
    width: max-content;
    max-width: calc(100vw - 64px);
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    box-shadow: 0 8px 24px rgb(0 0 0 / 30%);
  }
  .state-menu-list button {
    min-height: 32px;
    padding: 4px 10px;
    font: inherit;
    font-size: 0.8125rem;
    text-align: left;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--ink);
    cursor: pointer;
  }
  .state-menu-list button:hover {
    background: var(--surface-sunken);
  }
  .state-menu button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  @media (width <= 760px) {
    .state-menu-pill,
    .state-menu-list button {
      min-width: 44px;
      min-height: 44px;
    }
  }
</style>
