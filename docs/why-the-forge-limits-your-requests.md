# Why a forge limits your requests

When the dashboard says a forge is rate limited, the forge has refused its
requests until a reset time. It isn't a fault in the dashboard. This page
explains how each forge limits requests and why a budget runs out.

## How GitHub and Forgejo limit requests

**GitHub** gives each account or installation a request budget and reports it on
every response: the limit, what is left and when it resets. REST and GraphQL are
two separate budgets, shown as "GH REST" and "GH GraphQL". A spent REST budget
doesn't stop GraphQL, and the other way round. The numbers differ by kind of
credential and change over time, so GitHub's own pages have them:

- [Rate limits for the REST API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- [Rate limits and query limits for the GraphQL API](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api)

GitHub also has secondary limits against bursts. One can refuse a request while
budget is left. The dashboard still shows it as a rate limit, keeps the last
data and tries again at the next refresh.

**Forgejo** counts no requests and reports no budget. A limit there comes from a
proxy in front of the instance. When the proxy refuses a request, the dashboard
takes the reset time from its `Retry-After` header. The gauges, the banners and
the slowing down described in [Read the rate limit gauges](read-the-rate-limit-gauges.md)
apply to GitHub only.

## Why a budget runs out

- **A shared credential.** A personal access token acts as your GitHub account,
  so its budget is the account's. Your own `gh` use, other tools, scripts and CI
  spend the same budget.
- **Many tracked repositories.** One GraphQL query returns every repository with
  its pull requests, issues and CI status, and a bigger answer costs more.
- **Refreshing often.** Each full refresh spends budget. `REFRESH_INTERVAL` sets
  how often it runs. While every tracked repository has a healthy webhook, the
  wait is four times longer.
- **No token at all.** Without a credential GitHub counts requests per address,
  and allows only 60 an hour. That suits a few repositories at most.

A GitHub App installation has a budget of its own, apart from your tokens and
other tools, so the polling, the largest cost, no longer draws on a shared one.
See [Create a GitHub App from Settings](create-a-github-app-from-settings.md).

## Where to go next

- [Read the rate limit gauges](read-the-rate-limit-gauges.md) shows what each
  level means.
- [When the rate limit is reached](when-the-rate-limit-is-reached.md) says what
  you can still do, and what to change.
