# Read the navigation counts

Each item in the navigation shows how many items its page lists, and how many
are failing. It's one pill, and every count has its own glyph, so colour is
never the only signal.

## The parts

- A neutral **total**, left out when it would only repeat the single count
  (2 running of 2 shows "2 running").
- The outcomes: failing in red, then passing in green, then a stop glyph in
  neutral ink for cancelled.
- After a thin divider (not on a phone), the state: running in amber with a
  spinner, and queued with an hourglass, for what only waits for a runner.
- A neutral count with a dashed circle, worded "without checks", for pull
  requests with no checks. They aren't counted as running.
- A pull request held for workflow approval is a part of its own, "waiting for
  approval", so the numbers add up to the total.

A zero is never drawn. Branches counts default branches and adds a neutral
count for branches with no pipeline. Pull requests, Releases and Bots count
their own kind.
Issues counts open issues, without the Dependency Dashboard or what your
settings hide, and has no failing count. Hidden pull requests are in no number.

## Conflict and behind

Behind and in conflict aren't parts, so they aren't numbers. Each is a glyph at
the end of the pill, on a tint: a red triangle when the page holds a pull
request in conflict, then an amber up arrow when it holds one behind its base
branch. Conflict comes first, because it needs fixing by hand and a behind
branch needs only **Update branch**.

A screen reader hears the same in words: "15 2 10 3, Pull requests, 15 total,
2 failing, 10 passing, 3 running". The pill itself is hidden from it.

## Which links show

A page with nothing to show leaves the navigation. Pull requests, Bots and
Issues aren't in the header or the phone's tab bar while their total is 0.
Branches always shows. Releases joins it once its count is known, with no
number at zero. The page you're on keeps its link until you leave it, and a
typed address still opens an empty page.

Until the first snapshot answers, the header holds only Branches, Insights,
Settings and the current page. The rest come in as counts arrive.

On a phone (760px and below) the bar is Branches, PRs, Bots, Releases and
**More**. With nothing waiting, Issues takes the Releases slot (unless you're on
Releases) and Releases is the first row of **More**.

## How they stay current

Dashboard pages set the counts from each snapshot. The other signed-in pages
ask again every 30 seconds while the tab is visible. The last counts are kept
in the tab, so numbers and links don't blank between pages. Signing out
forgets them. A failed read keeps the last counts.

A pull request whose live jobs say something new about CI moves from one
number to the other at once.
