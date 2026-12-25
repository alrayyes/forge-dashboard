# Read the pull request details

## How they load

The pop-up loads when it opens and never as part of the board's refresh, so no
forge budget goes on rows nobody opens. Resting on a title for 150 milliseconds
reads it early.

- Details you read before, the last 40, show at once and a quiet read follows.
  If it differs, only the changed parts are swapped, so scroll, focus and any
  selected text stay, and a polite note says so.
- If that read fails, the earlier details stay with a note that they may be out
  of date.
- While the pop-up is open, a refresh that shows an update reads it again.
- It shows the first 50 comments and says so when there are more.

When the details can't load, the pop-up says so with **Try again**. If the
forge's budget is spent, it says when that resets.

## The header

The header starts with the forge's pill, then the repository name and the
number as plain text. **Open on GitHub** (or **Forgejo**) sits beside the close
button, or under the title on a phone.

Below are the CI slot, a **Conflict**, **Conflict not confirmed** or **Blocked**
pill when the row has one, the title, and quiet outlined chips: draft, bot,
labels and, on Releases, the version. An **Auto-merge on** or **Auto-update**
chip joins them only when no switch or armed block in the pop-up already says
it.

Each comment shows the author's avatar, a relative time and an "edited" mark.
The avatar and name link to the author. Hover or focus a reaction to see who
gave it. Reactions are display only.

## The description text

The text is Markdown. A short list of HTML tags such as `details`, `a` and `img`
is drawn, and any other tag shows as text. HTML comments are hidden.

- Images load only through the dashboard's server. An image it won't fetch
  shows as a link or its alt text.
  [Which image addresses work](which-image-addresses-work.md) lists them.
- Only absolute `http`, `https` and `mailto` links are links. They open in a new
  tab.
- Task list items show as read-only checkboxes. Ticking one changes nothing.
- Emoji codes such as `:robot:` show as the emoji.
- A fenced code block that names a language is coloured, and draws plain first.
  A block over 50,000 characters stays plain.

## `#12` in the text

In the description, release notes and comments, `#12` and `owner/repo#12` open
that item's pop-up in place when the dashboard tracks the repository. A middle
click still works. Closing it puts focus back where you were.

A reference to a repository the dashboard doesn't track stays a forge link in a
new tab. While you rest on it, the dashboard asks the forge about it. If the
forge has answered by the time you click, a plain click opens a read-only
pop-up with no Close, Comment or Reopen. A click before that, or on an item the
forge can't read, follows the link. Code and text such as `abc#12` stay as written.
