# Error pages

The dashboard has its own error pages, built with the rest of the web app as
`404.html` ("Page not found") and `500.html` ("Something went wrong on our
side"). The Go server sends the first for an address nothing matches and the
second for a crash, each with its real status code. Asking for either file by
name gets the 404, never a 200. Each page says what happened in plain words and
gives a way back: a primary link to Main branches and a list of Pull requests,
Releases, Bots, Issues, Insights and Settings. The 500 page also has a `Try
again` link to the same address. They show nothing about the server: no stack
trace, path, host, or release version. Anyone can trigger one, and a version
tells an attacker which known weaknesses to try. They follow the light or dark
theme. They run no script, so the version slot in the footer stays empty on
them. The same no-script rule means the app's router can't swap one for the page
whose address it was sent at. Inside the app, `+error.svelte` renders the same
page for an error the router meets, and `handleError` keeps the message generic.
`src/error.html` is the static fallback for an error the app can't render
itself.

## Request ID on the page

When the page has a request id (the same one Copy holds, below), it shows
`Request ID: …` under the sentence, so a screenshot can be matched to a log
line. It is left out under the same conditions as Copy's line.

## Stale deploy: one reload

A deploy replaces the app's script files, so a tab opened before it can fail to
load a chunk ("Failed to fetch dynamically imported module", "error loading
dynamically imported module", "Importing a module script failed"). The page
reloads once to pick up the new version instead of showing the error page. A
flag in `sessionStorage` holds the time of the reload and keeps another one
away for 60 seconds, so it can't loop; a second failure in that minute shows
the error page as usual. With no usable `sessionStorage` it doesn't reload.

## Copy error details

Once the app is running, the error page has a **Copy error details** button
beside the links. The prerendered files run no script, and the server's own 404
and 500 are those files, so they never show it. Only an error the app's router
meets does, which makes it rare in practice. The button puts a short list on
the clipboard and says **Copied** for a moment. The list is a fixed set of
fields, never the page's state: the status, the page's path without its query
(an email-shaped piece of it, which a mistyped address can hold, is replaced
with `[address]`), the time the page appeared, the failing call's route pattern
with its status or "network error" (`GET /api/v1/dashboard`, only when that
read failed), the release, and `Request ID`, the dashboard's own
`X-Request-Id` from that failed read's answer, or else from the last 5xx answer
the page got from the dashboard's API (the not-found page names none). The
line is left out when no answer came (a network error), when the server sent
none, or when the value isn't 1 to 64 letters, digits, `-` or `_` as the API
spec defines. No cookie, token, filter value or address goes in.

The red "Your filters were not saved on the server" notice has the same button.
Its list is the route (`PUT /api/v1/settings/filter-state`), the status the
server answered or "network error", the time, the release and the same
`Request ID` line under the same rules, and none of the filters that were being
saved.

## What the dashboard logs about it

An exception the page didn't expect also goes to the server's log as one
warning line, so the cause can be found from the request id. The page sends
the error's name and first line, the first stack frame (no host, no query),
the page's route, the release and the request id above. Credentials and
addresses are masked in the page and again on the server, and nothing else of
the error or the page goes. The page sends a few per session, never the same
one twice, and the server limits each client address further. It needs a
signed-in session, so an error on the sign-in page is not sent.
