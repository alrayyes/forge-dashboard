# Read the navigation counts

Each navigation item shows how many items its page lists, and how many
are failing. It's one pill, every count with its own glyph, so colour is
never the only signal.

## The parts

- A neutral **total**, left out when it would only repeat the single count
  (2 running of 2 shows "2 running").
- The outcomes: failing in red, then passing in green, then a stop glyph in
  neutral ink for cancelled. An arc turns round failing's cross while any still
  run (still with reduced motion).
- After a thin divider (not on a phone), the state: running in amber with a
  spinner, and queued with an hourglass, ringed by a turning arc if a check
  passed.
- A neutral count with a dashed circle, worded "without checks", for pull
  requests with no checks. They aren't counted as running.
- A pull request held for workflow approval is a part of its own, "waiting for
  approval", so the numbers add up to the total.

Zero is never drawn. Branches counts default branches and adds a neutral
count for branches with no pipeline. Pull requests, Releases and Bots count
their own kind.
Issues counts open issues, without the Dependency Dashboard or what your
settings hide, and has no failing count. Milestones counts open milestones,
leaving out ignored repositories. Hidden pull requests are in no number.

## Conflict and behind

Behind and in conflict aren't parts, so they aren't numbers. Each is a glyph at
the end of the pill, on a tint: a red triangle when the page holds a pull
request in conflict, then an amber up arrow when it holds one behind its base
branch. Conflict comes first: it needs fixing by hand, a behind branch only
**Update branch**. One that's both shows just the triangle.

A screen reader hears it in words: "15 2 10 3, Pull requests, 15 total,
2 failing, 10 passing, 3 running".

## Which links show

A page with nothing to show leaves the navigation. Pull requests, Bots and
Issues aren't in the header or the phone's tab bar while their total is 0.
Branches and Milestones always show. Releases joins them once its count is
known, with no number at zero. The page you're on keeps its link until you leave
it, and a typed address still opens an empty page.

Until the first snapshot, the header holds only Branches, Milestones,
Insights and the current page.

Each header button is named. Settings, Audit log and Help are under your
picture.

On a phone (760px and below) the bar is Branches, PRs, Bots, Releases and
**More**. With nothing waiting, Issues takes the Releases slot, even on
Releases. Releases then tops **More**, which shows as current.
**More** also holds Milestones.

## How they stay current

Dashboard pages set the counts from each snapshot. Other signed-in pages ask
every 30 seconds while visible. The tab keeps the last counts, so nothing
blanks between pages or after a failed read. Signing out forgets them.

Live jobs update them at once.
