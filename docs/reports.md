# Reports

Every push to `main` that passes CI publishes the generated reports at
<https://apis.ryankes.eu/forge-dashboard/reports/>:

- [Test results](https://apis.ryankes.eu/forge-dashboard/reports/tests/), the
  JUnit XML of the Go tests (`unit.xml`) and the Playwright journeys
  (`e2e.xml`).
- [Coverage](https://apis.ryankes.eu/forge-dashboard/reports/coverage/), an
  HTML page built by [`ReportGenerator`](https://github.com/danielpalme/ReportGenerator)
  (a line-coverage summary and a sortable per-package and per-file table), plus
  `coverage.xml` (Cobertura) and the native Go `coverage.out`.
- [Lighthouse](https://apis.ryankes.eu/forge-dashboard/reports/lighthouse/),
  one report (and its JSON) for the login page and for each signed-in page,
  under fixed names such as `login.report.html` and `home.report.json` that
  don't change between deploys. Only each page's representative run is kept.
  `lighthouse/report.html` and `report.json` stay as the first page's run.

Lighthouse runs on a push to `main` and weekly, not on pull requests: every
assertion in `lighthouserc.json` is a warning, so its scores are advisory and
never fail a build. The `ci` run on `main` keeps the raw reports as the
`lighthouse-reports` artifact, and the published pages above are the copy to
read.

The [`lighthouse` workflow](https://github.com/alrayyes/forge-dashboard/actions/workflows/lighthouse.yml)
also runs the audit every Monday, and on demand with `gh workflow run
lighthouse`, so a quiet week still gets scores. It publishes nothing: open the
run and download its `lighthouse-reports` artifact, which is kept for 7 days.

To see a score for a branch, run `bun run test:lighthouse` against a
built binary locally.
