package api

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// OfflineRunners matches components.schemas.OfflineRunners.
type OfflineRunners struct {
	Runners []OfflineRunner `json:"runners"`
}

// OfflineRunner matches components.schemas.OfflineRunner.
type OfflineRunner struct {
	Forge        dashboard.Forge `json:"forge"`
	Repo         string          `json:"fullName"`
	Name         string          `json:"name"`
	OfflineSince time.Time       `json:"offlineSince"`
	URL          string          `json:"url"`
	// NoRunnerOnline is true when the repository has no runner online at all.
	NoRunnerOnline bool `json:"noRunnerOnline"`
	dashboard.Hiding
}

// handleOfflineRunners serves the repository runners seen offline on two reads
// in a row. It is for a signed-in session only, and each call is a read.
func handleOfflineRunners(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		runners, open, serr := readOfflineRunners(r.Context(), deps)
		if serr == nil {
			hides, err := hidesFor(r.Context(), deps, settings.HiddenOfflineRunner, open)
			if err != nil {
				serverError(w, r, err, "could not read what is hidden")

				return
			}
			for i := range runners {
				hides.mark(&runners[i].Hiding, settings.HiddenOfflineRunner, runners[i].Forge, runners[i].Repo)
			}
		}
		serveSessionList(w, r, serr, OfflineRunners{Runners: runners})
	}
}

// readOfflineRunners asks each forge for the runners of the repositories the
// board follows. A forge with no connection, or a source that can't list
// runners, has none. open is what each listed repository has offline, the
// runners not yet seen twice included.
func readOfflineRunners(ctx context.Context, deps Deps) ([]OfflineRunner, openItems, *statusError) {
	all := []dashboard.OfflineRunner{}
	open := openItems{}
	failed := false
	for _, forge := range []dashboard.Forge{dashboard.ForgeGitHub, dashboard.ForgeForgejo} {
		reader, repos, creds, ok, serr := followedForgeReader[dashboard.RunnerReader](ctx, deps, forge)
		if serr != nil {
			noteNeeds(ctx, deps, listOfflineRunners, nil, true)

			return nil, nil, serr
		}
		if !ok {
			continue
		}
		base := "https://github.com"
		if forge == dashboard.ForgeForgejo {
			base = strings.TrimRight(creds.ForgejoURL, "/")
		}
		all = append(all, deps.RunnerWatch.Read(ctx, reader, forge, repos, func(repo string) string {
			return base + "/" + repo + "/settings/actions/runners"
		})...)
		failed = failed || deps.RunnerWatch.Failed(forge, repos)
		for repo, ids := range deps.RunnerWatch.Listed(forge, repos) {
			open[hideRepo{forge, repo}] = ids
		}
	}
	slices.SortStableFunc(all, func(a, b dashboard.OfflineRunner) int { return a.OfflineSince.Compare(b.OfflineSince) })

	out := make([]OfflineRunner, 0, len(all))
	for _, o := range all {
		out = append(out, OfflineRunner{
			Forge: o.Forge, Repo: o.Repo, Name: o.Name, URL: o.URL, OfflineSince: o.OfflineSince.UTC(),
			NoRunnerOnline: o.NoRunnerOnline, HideID: o.ID,
		})
	}

	noteNeeds(ctx, deps, listOfflineRunners, hiddenItems(settings.HiddenOfflineRunner, out, func(o OfflineRunner) (dashboard.Forge, string, string) {
		return o.Forge, o.Repo, o.HideID
	}), failed)

	return out, open, nil
}
