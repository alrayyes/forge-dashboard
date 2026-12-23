<script lang="ts">
  // The state pill as a menu button: what can be done about the state sits
  // behind the pill that names it (#7278).
  import { tick } from "svelte";
  import type { StateMenu } from "#lib/issue-dialog-actions.js";
  import AttrIcon from "#lib/ui/AttrIcon.svelte";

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

  // Safari does not focus a button on click, so pressing the pill while the
  // menu is open takes focus out of it first (relatedTarget null) and the
  // menu closes before the click lands. The click would then open it again.
  // What the press found is read before that.
  let wasOpen = false;

  function onKeydown(event: KeyboardEvent) {
    if (!open) {
      // The menu-button pattern: the arrows open it from the pill.
      if (
        event.target === pill &&
        (event.key === "ArrowDown" || event.key === "ArrowUp")
      ) {
        event.preventDefault();
        void show();
      }
      return;
    }
    // Kept from the dialog, which would close on the same press.
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const all = items();
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      all[event.key === "Home" ? 0 : all.length - 1]?.focus();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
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
    onpointerdown={() => (wasOpen = open)}
    onpointerleave={(event) => {
      // A touch press fires leave before its click, so only a mouse drag-off
      // forgets what the press found.
      if (event.pointerType === "mouse") wasOpen = false;
    }}
    onpointercancel={() => (wasOpen = false)}
    onclick={() => {
      // A keyboard click has no pointerdown before it.
      const was = wasOpen || open;
      wasOpen = false;
      if (was) close();
      else void show();
    }}
  >
    {menu.label}<span class="sr-only">, change state</span>
    <span aria-hidden="true">&#9662;</span>
  </button>
  {#if open}
    <div
      class="state-menu-list"
      id={listId}
      role="menu"
      aria-labelledby="{listId}-caption"
    >
      <!-- Names the menu for what it does: moves the item to another state. -->
      <span
        class="state-menu-caption"
        id="{listId}-caption"
        role="presentation"
      >
        Change state
      </span>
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
          {#if item.icon}
            <span class="state-item-icon">
              <AttrIcon name={item.icon} size={16} />
            </span>
          {/if}
          <span>{item.label}</span>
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
    border: 1px solid var(--border-strong);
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
  .state-menu-caption {
    padding: 4px 10px;
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  .state-menu-list button {
    display: flex;
    align-items: center;
    gap: 8px;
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
  .state-item-icon {
    display: inline-flex;
    flex: none;
    color: var(--ink-2);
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
