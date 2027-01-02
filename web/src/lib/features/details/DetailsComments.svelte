<script lang="ts">
  // The details dialog's conversation (#5182): each comment's author, time and
  // text with its reactions, then the notes for a thread that was cut and for
  // review comments on lines of code, which the server only counts.
  import { avatarSrc, noteImageFailed } from "#lib/ui/avatar.js";
  import type { Schema } from "#lib/data/api.js";
  import { profileHref } from "#lib/data/profile-link.js";
  import { relativeTime } from "./comments.js";
  import DetailsMarkdown from "./DetailsMarkdown.svelte";
  import DetailsReactions from "./DetailsReactions.svelte";
  import DetailsSection from "./DetailsSection.svelte";

  let {
    comments,
    commentCount,
    commentsTruncated,
    html,
    forgeId,
    forgeLabel,
    url,
    landedId,
    lineNote,
    read = "done",
    brokenAvatars = $bindable(),
    shown = $bindable(),
  }: {
    comments: Omit<Schema<"DetailsComment">, "format">[];
    commentCount: number;
    commentsTruncated: boolean;
    // Markdown rendered to safe HTML, by comment id.
    html: Record<string, string>;
    forgeId: string;
    forgeLabel: string;
    // The item on the forge, where the rest of a cut thread is read.
    url: string;
    // The comment the comment pill landed on, which takes the tabindex focus
    // needs (#5002).
    landedId: string | null;
    lineNote: { text: string; link: string } | null;
    // "loading" and "failed" stand for a conversation the answer did not carry
    // (#7906): its empty list is not "no comments".
    read?: "done" | "loading" | "failed";
    // Avatars that failed to load, by comment id: they fall back to an
    // initial. The dialog clears them on a full load.
    brokenAvatars: Record<string, boolean>;
    shown: string | null;
  } = $props();

  // The address that has loaded for each, so its initial can give way. Kept
  // while the <img> is: one that survives a close never fires `load` again.
  let loadedAvatars = $state<Record<string, string>>({});
  // A stable function, so it only runs as the <img> comes and goes.
  function forgetOnRemoval(img: HTMLImageElement) {
    return () => {
      delete loadedAvatars[img.dataset.comment ?? ""];
    };
  }
</script>

<DetailsSection
  heading={read === "done" ? `Comments (${commentCount})` : "Comments"}
>
  {#if read === "loading"}
    <p
      class="details-note"
      role="status"
      data-testid="details-comments-loading"
    >
      Loading comments.
    </p>
  {:else if read === "failed"}
    <p class="details-note" role="alert" data-testid="details-comments-failed">
      The comments could not be read. Open the {forgeLabel} page to see them.
    </p>
  {:else if comments.length === 0}
    {#if !lineNote}
      <p class="details-note">No comments.</p>
    {/if}
  {:else}
    <ol class="details-comments">
      {#each comments as c (c.id)}
        {const login = $derived(c.author?.login ?? "ghost")}
        <!-- -1 only, on the one comment the comment pill lands on:
          focusable by script and left out of the tab order. -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <li
          class="details-comment"
          tabindex={c.id === landedId ? -1 : undefined}
        >
          <div class="comment-head">
            {#snippet person()}
              {const src = $derived(avatarSrc(forgeId, c.author?.avatarUrl))}
              <!-- The initial is always drawn, with the picture over it, so a
              slow or missing one is never an empty circle (#5124). -->
              <span
                class={[
                  "avatar",
                  {
                    "has-picture": src !== null && loadedAvatars[c.id] === src,
                  },
                ]}
                aria-hidden="true"
              >
                {c.author ? login.charAt(0).toUpperCase() : "?"}
                {#if src && !brokenAvatars[c.id]}
                  <img
                    class="avatar"
                    {src}
                    alt=""
                    width="32"
                    height="32"
                    loading="lazy"
                    referrerpolicy="no-referrer"
                    data-comment={c.id}
                    {@attach forgetOnRemoval}
                    onload={() => (loadedAvatars[c.id] = src)}
                    onerror={() => {
                      noteImageFailed(src);
                      brokenAvatars[c.id] = true;
                    }}
                  />
                {/if}
              </span>
              <span class="comment-login">{login}</span>
            {/snippet}
            <!-- The avatar and the name are one link to the person's page on
            the forge: two links to one place would read as the same link
            twice. A deleted account, or a forge the board has no address for
            yet, stays plain text. -->
            {#if profileHref(c.author?.url)}
              <a
                class="comment-person"
                href={profileHref(c.author?.url) ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
              >
                {@render person()}
              </a>
            {:else}
              {@render person()}
            {/if}
            <span class="comment-time">
              {relativeTime(c.createdAt)}
            </span>
            {#if c.edited}<span class="comment-edited"> edited </span>{/if}
          </div>
          <DetailsMarkdown html={html[c.id]} />
          {#if c.truncated}
            <p class="details-note">Cut at 20,000 characters.</p>
          {/if}
          <DetailsReactions reactions={c.reactions} scope={c.id} bind:shown />
        </li>
      {/each}
    </ol>
    {#if commentsTruncated}
      <!-- Pinned after a jump: a tall newest comment would hide it. -->
      <p class={["details-note", { "details-cut-pinned": landedId !== null }]}>
        Showing the first {comments.length} of {commentCount}
        comments.
        <a href={url} data-forge-link target="_blank" rel="noopener noreferrer">
          Read the rest on {forgeLabel}<span class="visually-hidden">
            (opens in a new tab)
          </span>
        </a>
      </p>
    {/if}
  {/if}
  {#if lineNote}
    <p class="details-note">
      {lineNote.text}
      <a href={url} data-forge-link target="_blank" rel="noopener noreferrer">
        {lineNote.link} on {forgeLabel}<span class="visually-hidden">
          (opens in a new tab)
        </span>
      </a>
    </p>
  {/if}
</DetailsSection>

<style>
  .details-comments {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .details-comment {
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    min-width: 0;
  }
  .details-cut-pinned {
    position: sticky;
    /* Past the body's bottom padding, where text would show under it. */
    bottom: -20px;
    z-index: 1;
    padding: 8px 0;
    background: var(--surface);
  }
  /* The phone sheet's one scroll area has no bottom padding of its own (the
     body's lies inside it), so the note pins at its edge, not past it (#6180).
     Keep the query in step with the dialog's. */
  @media (width <= 760px), (max-height: 500px) {
    .details-cut-pinned {
      bottom: 0;
    }
  }
  /* Back in the flow while focus is on something inside a comment, so the
     note never covers it. scroll-padding would move the body when the note's
     own link takes focus. */
  :global(.details-section:has(.details-comment :focus)) .details-cut-pinned {
    position: static;
  }
  /* Not :focus-visible: after a click on the pill the mark must show too. */
  .details-comment:focus {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .comment-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 8px;
    font-size: 0.78125rem;
  }
  .avatar {
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    object-fit: cover;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--neutral-bg);
    color: var(--ink-2);
    font-weight: 600;
    font-size: 0.875rem;
  }
  /* The initial's circle needs an edge, or it reads smaller than a picture
     (#5008). */
  span.avatar {
    box-sizing: border-box;
    border: 1px solid var(--control-border);
    position: relative;
    /* The initial isn't part of a copied comment, as on the rows (#5124). */
    -webkit-user-select: none;
    user-select: none;
  }
  /* Over the edge too, and with no fill of its own, so the initial shows
     until the picture has painted (#5124). */
  span.avatar > img.avatar {
    position: absolute;
    top: -1px;
    left: -1px;
    box-sizing: border-box;
    border: 1px solid var(--control-border);
    background: var(--avatar-backing);
  }
  span.avatar.has-picture {
    border-color: transparent;
    color: transparent;
  }
  .comment-login {
    font-weight: 600;
  }
  /* The avatar and the name are one link to the person's page on the forge;
     24px tall at least (WCAG 2.5.8), 44px on a phone. */
  .comment-person {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 24px;
    color: inherit;
    text-decoration: none;
  }
  .comment-person:hover .comment-login {
    text-decoration: underline;
  }
  .comment-person:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: 4px;
  }
  @media (width <= 480px) {
    .comment-person {
      min-height: 44px;
    }
  }
  .comment-time,
  .comment-edited {
    color: var(--ink-2);
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
