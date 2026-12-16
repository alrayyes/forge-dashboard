# Help is short pages written for the app

Status: accepted (2026-12-16)

## Context

Help first mirrored the long files under `docs/`. They were written for people
reading on the code host, so they run long, link to each other and to source
files, and lean on the host's rendering. In the app that showed: a page of
several thousand words, links that led nowhere, and no pictures. An early
rule said Help links nothing to a code host, so the app never sends a reader
away from itself.

## Options

- **Split the long pages.** Cut each one at its headings and keep the text.
  It is the smaller change, but a section cut from a long page still assumes
  the rest. It opens with context that is gone, and links to siblings that
  may not exist in Help.
- **Write short pages.** Each page answers one task for one reader, written for
  the app from the start. It costs more writing, and the long pages stay as
  the reference.

## Decision

Short pages, written separately. Each is in `USER_DOCS` in
`web/src/lib/help/docs-list.ts`, sits in one group (connect, merge, fix or
understand), and has 500 words or fewer. `bun run lint:help` enforces the cap
and names a page over it.

The long pages stay in `LEGACY_DOCS` until every page that replaces them is
written. Until then the word cap skips them, they keep their address, and the
index lists them under "More help", so nothing goes missing. Once the last
replacement exists, the long file goes, and its address stays in
`OLD_ADDRESSES` and opens a short page that lists the new ones.

Pictures are embedded in the binary. The Content Security Policy sets
`img-src 'self'` (`internal/api/server.go`), so an image on a code host would
be blocked. Help also fetches nothing from a code host at run time, which
keeps it working for an instance that can't reach one. A picture is a WebP
with alt text.

The index ends with one link to the full docs on the code host. This changes
the earlier rule that Help links nothing to a code host. The long pages are
still the reference, and a reader who needs more should get there from the
index. It is the only such link, and the pages themselves fetch nothing.

## Consequences

- Writing Help costs more. Each page is a new text, not a cut of an old one,
  and the two can drift apart. A fix to a long page needs a look at its short
  ones.
- A page over 500 words fails lint. The fix is to split the task, not to raise
  the cap.
- Pictures grow the binary, so each is compressed and sized to how it shows.
- Help is useful without network access to the code host, apart from the one
  link.
- Because the long pages stay until their replacements exist, Help is never
  shorter on content than before the change.

## Sources

- [Content-Security-Policy image sources](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/img-src)
  on which image sources a page may load
