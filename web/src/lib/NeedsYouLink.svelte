<!-- The bell next to the avatar (#8875): a link to the Needs you page with how many
lines wait there. The number, what is urgent and what couldn't be read all come
from the server. -->
<script lang="ts">
  import type { Schema } from "#lib/data/api.js";

  // `failed` says the last read of the count went wrong.
  let {
    count,
    failed = false,
    current = false,
  }: {
    count?: Schema<"NeedsYouCount">;
    failed?: boolean;
    current?: boolean;
  } = $props();

  const total = $derived(count?.total ?? 0);
  const urgent = $derived(count?.urgent ?? 0);
  const unread = $derived((count?.unread.length ?? 0) > 0);
  // No line known with a list unread is not "nothing".
  const unknown = $derived(count ? total === 0 && (unread || failed) : failed);
  const name = $derived.by(() => {
    if (unknown) return "Needs you: couldn’t be checked";
    if (!count) return "Needs you";
    if (total === 0) return "Needs you: nothing right now";
    return [
      `Needs you: ${total}`,
      urgent > 0 ? `, ${urgent} urgent` : "",
      unread ? ", some not checked" : "",
    ].join("");
  });
  const shown = $derived.by(() => {
    if (unknown) return "?";
    if (!count) return "–";
    if (total === 0) return "";
    return total > 99 ? "99+" : String(total);
  });
</script>

<a
  class={[
    "theme-toggle needs-you-link",
    { urgent: urgent > 0, people: urgent === 0 && total > 0 },
  ]}
  href="/needs-you.html"
  aria-label={name}
  title={name}
  aria-current={current ? "page" : undefined}
>
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M10.3 21a2 2 0 0 0 3.4 0" /><path
      d="M3.3 15.3A1 1 0 0 0 4 17h16a1 1 0 0 0 .7-1.7C19.4 14 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.4 6-2.7 7.3"
    />
    {#if urgent > 0}<path d="M12 6.5v4M12 13.5v.01" />{/if}
  </svg>
  {#if shown}
    <span
      class={["nav-pills", { "nav-pending": !count && !unknown }]}
      aria-hidden="true"
    >
      <span class="nav-total">{shown}</span>
    </span>
  {/if}
</a>
