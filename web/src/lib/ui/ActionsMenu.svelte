<script lang="ts">
  // A ⋯ button and the menu it opens (#7282): the rarely used actions of the
  // dialog, or of a "Needs you" line (#8463). Opens, moves and closes like the state pill's menu;
  // focus comes back to the button.
  import { tick } from "svelte";
  import type { ActionsMenu } from "./actions-menu-types.js";

  let {
    groups,
    label = "More actions",
    id,
  }: {
    groups: ActionsMenu;
    // The name of the button and its menu, to tell two menus apart.
    label?: string;
    id?: string;
  } = $props();

  const listId = $props.id();
  let open = $state(false);
  let root = $state<HTMLElement>();
  let button = $state<HTMLButtonElement>();

  // A cell's id can be its label (spaces and all) or repeat, and a space is
  // two names to aria-describedby, so the id is the place in the list.
  const whyId = (group: number, at: number) => `${listId}-${group}-${at}-why`;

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
    button?.focus();
  }

  // Safari does not focus a button on click, so pressing ⋯ while the menu is
  // open closes it on focusout before the click lands, and the click would
  // open it again. What the press found is read before that.
  let wasOpen = false;

  function onKeydown(event: KeyboardEvent) {
    if (!open) {
      if (
        event.target === button &&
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
    if (event.key === "Tab") {
      open = false;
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
  class="actions-menu"
  bind:this={root}
  onkeydown={onKeydown}
  onfocusout={onFocusout}
  role="presentation"
>
  <button
    type="button"
    class="actions-menu-button"
    {id}
    bind:this={button}
    aria-label={label}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={open ? listId : undefined}
    onpointerdown={() => (wasOpen = open)}
    onpointerleave={(event) => {
      if (event.pointerType === "mouse") wasOpen = false;
    }}
    onpointercancel={() => (wasOpen = false)}
    onclick={() => {
      const was = wasOpen || open;
      wasOpen = false;
      if (was) close();
      else void show();
    }}
  >
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle
        cx="19"
        cy="12"
        r="2"
      />
    </svg>
  </button>
  {#if open}
    <div class="actions-menu-list" id={listId} role="menu" aria-label={label}>
      {#each groups as group, at (at)}
        {#if at > 0}<div
            class="actions-menu-divider"
            role="separator"
          ></div>{/if}
        {#each group as item, place (place)}
          <button
            type="button"
            role="menuitem"
            tabindex="-1"
            aria-disabled={item.pending ? "true" : undefined}
            aria-describedby={item.reason ? whyId(at, place) : undefined}
            onclick={() => {
              if (item.pending) return;
              close();
              item.run();
            }}
          >
            {item.label}
            {#if item.reason}<span
                class="actions-menu-reason"
                aria-hidden="true"
                id={whyId(at, place)}
              >
                {item.reason}
              </span>{/if}
          </button>
        {/each}
      {/each}
    </div>
  {/if}
</div>

<style>
  .actions-menu {
    position: relative;
  }
  .actions-menu-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface-sunken);
    color: var(--ink-2);
    cursor: pointer;
  }
  .actions-menu-button:hover {
    color: var(--ink);
  }
  .actions-menu-list {
    position: absolute;
    z-index: 2;
    top: calc(100% + 4px);
    right: 0;
    display: flex;
    flex-direction: column;
    width: max-content;
    max-width: calc(100vw - 80px);
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    box-shadow: 0 8px 24px rgb(0 0 0 / 30%);
  }
  .actions-menu-list button {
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
  .actions-menu-list button:hover {
    background: var(--surface-sunken);
  }
  .actions-menu-list button[aria-disabled="true"] {
    color: var(--ink-2);
    cursor: default;
  }
  .actions-menu-reason {
    display: block;
    font-size: 0.85em;
    opacity: 0.8;
    white-space: normal;
  }
  .actions-menu-divider {
    height: 1px;
    margin: 4px 0;
    background: var(--border);
  }
  .actions-menu button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  @media (width <= 760px) {
    .actions-menu-button {
      width: 44px;
      height: 44px;
    }
    .actions-menu-list button {
      min-height: 44px;
    }
  }
</style>
