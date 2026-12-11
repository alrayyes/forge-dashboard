<!--
@component
The Dependabot control of a row: Rebase, the common and safe command, as the
main button, with Recreate in a menu behind a toggle, or the confirm step that
stands in for both once Recreate is armed. The board says what it reads, which
menu is open, and what a press does; it still decides whether either can be
asked for. A locked command says why. A Rebase that says other words once
pressed says them, and ignores more presses, until the row is drawn again. The
buttons stay focusable throughout. The details dialog's footer draws the same
component, a command to a button, from a single offer, with no menu to open.
-->
<script lang="ts" module>
  export type DependabotCommand =
    | {
        kind: "open";
        action: "rebase" | "recreate";
        /** The id the board finds the button by to give it focus. */
        id: string;
        label: string;
        /** What it says from the press until the next draw. */
        pressedLabel?: string;
        press(button: HTMLButtonElement): void;
      }
    | {
        kind: "locked";
        label: string;
        /** Why it can't be asked for. */
        reason: string;
        /** The id of the button, where the board looks for it. */
        id?: string;
        /** Print the reason beside the button, where a bubble would be clipped. */
        printed?: boolean;
        /** The element that already says why: the button prints nothing. */
        describedBy?: string;
      };

  export type DependabotOffer =
    | {
        /** One command on its own, as the details dialog's footer lists them. */
        kind: "single";
        main: DependabotCommand;
        /** Outlined, in the secondary slot beside the toggle (#6380). */
        secondary?: boolean;
      }
    | {
        kind: "split";
        main: DependabotCommand;
        /** Recreate, in the menu; none leaves the main button alone. */
        recreate: DependabotCommand | null;
        toggleId: string;
        menuId: string;
        open: boolean;
        toggle(): void;
      }
    | {
        kind: "confirm";
        /** The confirm button's id, where the board moves the focus. */
        id: string;
        noteId: string;
        armKey: string;
        groupLabel: string;
        /** How long the countdown runs, and how much of it has. */
        durationMs: number;
        elapsedMs: number;
        confirm(event: MouseEvent, button: HTMLButtonElement): void;
        cancel(event: MouseEvent): void;
      };
</script>

<script lang="ts">
  let {
    offer,
    outlined = false,
  }: { offer: DependabotOffer; outlined?: boolean } = $props();

  const reasonId = $props.id();
  const look = $derived(
    offer.kind === "single" && offer.secondary
      ? "row-action row-action-secondary row-action-bot"
      : "row-action",
  );
  // Beside a live Merge the open buttons and the chevron give up their fill
  // (#6851). A locked one is already grey.
  const openLook = $derived(outlined ? `${look} row-action-outlined` : look);
  // The command last pressed. Each draw brings new ones.
  let pressed = $state.raw<DependabotCommand | null>(null);

  function press(command: DependabotCommand, button: HTMLButtonElement) {
    if (command.kind !== "open" || pressed === command) return;
    if (command.pressedLabel) pressed = command;
    command.press(button);
  }
</script>

<!-- No whitespace between the parts, as in the board's. Prettier would add
     some. -->
{#snippet command(c: DependabotCommand, key: string, item: boolean)}
  <!-- prettier-ignore -->
  {#if c.kind === "open"}<button
      type="button"
      class={openLook}
      id={c.id}
      role={item ? "menuitem" : undefined}
      data-bot-action={c.action}
      aria-disabled={pressed === c ? "true" : undefined}
      onclick={(event) => press(c, event.currentTarget)}
      >{pressed === c && c.pressedLabel ? c.pressedLabel : c.label}</button
    >{:else if c.describedBy}<span class="row-action-locked"
      ><button
        type="button"
        class={look}
        id={c.id}
        role={item ? "menuitem" : undefined}
        aria-describedby={c.describedBy}
        aria-disabled="true"
        >{c.label}</button
      ></span
    >{:else if c.printed}<span class="row-action-locked row-action-locked-visible"
      ><button
        type="button"
        class={look}
        id={c.id}
        role={item ? "menuitem" : undefined}
        aria-describedby={`${reasonId}-${key}`}
        aria-disabled="true"
        >{c.label}</button
      ><span class="row-action-note" id={`${reasonId}-${key}`}
        ><span class="row-action-note-reason">{c.reason}</span
      ></span
    ></span
    >{:else}<span class="row-action-locked"
      ><button
        type="button"
        class={look}
        id={c.id}
        role={item ? "menuitem" : undefined}
        aria-describedby={`${reasonId}-${key}`}
        aria-disabled="true"
        >{c.label}</button
      ><span class="row-action-locked-hint" aria-hidden="true">i</span
      ><span class="row-action-reason" id={`${reasonId}-${key}`} role="tooltip">{c.reason}</span
    ></span
    >{/if}
{/snippet}

<!-- prettier-ignore -->
{#if offer.kind === "confirm"}<span
    class="row-action-group confirm-group"
    data-arm-key={offer.armKey}
    role="group"
    aria-label={offer.groupLabel}
    ><button
      type="button"
      class="row-action confirm"
      id={offer.id}
      aria-describedby={offer.noteId}
      onclick={(event) => offer.confirm(event, event.currentTarget)}
      >Confirm recreate?</button
    ><button type="button" class="row-action cancel" onclick={(event) => offer.cancel(event)}
      >Cancel</button
    ><span class="confirm-hint" id={offer.noteId}
      >Recreate discards any edits made to this pull request.</span
    ><span class="confirm-hint">Esc or click away to cancel</span
    ><span
      class="confirm-countdown"
      aria-hidden="true"
      style:animation-duration={`${offer.durationMs}ms`}
      style:animation-delay={`-${offer.elapsedMs}ms`}
    ></span
  ></span
  >{:else if offer.kind === "split" && offer.recreate}<span class="row-action-group split-button"
    ><span class="split-button-bar"
      >{@render command(offer.main, "main", false)}<button
        type="button"
        class={outlined ? "row-action split-button-toggle row-action-outlined" : "row-action split-button-toggle"}
        id={offer.toggleId}
        aria-label="More Dependabot actions"
        aria-haspopup="menu"
        aria-expanded={offer.open}
        aria-controls={offer.menuId}
        onclick={() => offer.toggle()}
        ><svg
          viewBox="0 0 12 12"
          width="10"
          height="10"
          aria-hidden="true"
          focusable="false"
          ><path
            d="M2 4.5 6 8.5 10 4.5"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          /></svg
        ></button
    ></span
    >{#if offer.open}<div
        class="split-button-menu"
        id={offer.menuId}
        role="menu"
        aria-label="More Dependabot actions"
        >{@render command(offer.recreate, "item", true)}</div
    >{/if}</span
  >{:else}{@render command(offer.main, "main", false)}{/if}
