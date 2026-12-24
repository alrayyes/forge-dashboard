# Hide issues you don't want

Two standing rules in **Settings**, under **Issues**, keep issues out of
everything you see. They're saved with your account, so they follow you to
another browser.

- **Hide the Dependency Dashboard issue** leaves Renovate's Dependency
  Dashboard out everywhere.
- **Ignored issue titles** is a list of up to 20 patterns of up to 200
  characters. An issue whose title matches any of them is left out. A pattern
  matches anywhere in the title and ignores case, so `^Weekly report` leaves
  out every title that starts with those words.

Add a pattern in **Pattern**, then press **Add**. **Remove** drops an entry.
Blanks and repeats are dropped. Every change saves as you make it, with no
Save button. A "Saved." note under the card says it landed. A pattern the
server refuses goes back to the **Pattern** box with its error.

## What it changes

The server applies the rules, so the Issues badge in the navigation, the
Issues page and the Insights issue charts all leave those issues out, open or
closed. Repositories you ignore for issues are left out of them too. The Issues
page shows "N hidden" in its header, a link back to Settings (plain text at 0),
and Insights says "N hidden by your settings". The rules cover issues only, not
pull requests.

While a rule applies, the page's own field for it isn't shown: the **Hide
Dependency Dashboard** checkbox while the first is on, and the **Hide titles
matching (regex)** box while the list has an entry. What you typed there is
kept, not used, and comes back when you turn the rule off or empty the list.
**Clear filters** changes neither rule.

## How many each pattern hides

Next to each saved pattern, a label says how many of your open issues it hides
on its own: "hides 3 issues", "hides 1 issue" or "hides no issues". A typo
that matches nothing stands out. An issue that two patterns match counts for
both, so the labels can add up to more than the total hidden.

- A pattern you just added says "Counted once saved".
- When the server can't count yet, for instance on your first save, the
  labels say "Counting…" and the page asks again up to five times, two seconds
  apart. If no count arrives, nothing shows.

## Which patterns work

Settings uses Go's own pattern syntax (RE2). It can't look ahead or refer to
an earlier match, unlike the filter box on the Issues page. It can't run
slowly either, so no pattern is refused for being complex.

A pattern that matches the empty string, such as `.*` or `^`, is refused,
because it would hide every issue. A pattern that doesn't compile is refused
with the reason, as in `entry 2 ("("): missing closing )`. Nothing is saved
then, not the other patterns and not the other settings.

For a quick, temporary pattern, use the [filter box](find-an-issue.md#hide-titles-with-a-pattern)
instead.
