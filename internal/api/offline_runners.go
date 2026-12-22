package api

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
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
}

// handleOfflineRunners serves the repository runners seen offline on two reads
// in a row. It is for a signed-in session only, and each call is a read.
func handleOfflineRunners(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		runners, serr := readOfflineRunners(r.Context(), deps)
		serveSessionList(w, r, serr, OfflineRunners{Runners: runners})
	}
}

// readOfflineRunners asks each forge for the runners of the repositories the
// board follows. A forge with no connection, or a source that can't list
// runners, has none.
func readOfflineRunners(ctx context.Context, deps Deps) ([]OfflineRunner, *statusError) {
	all := []dashboard.OfflineRunner{}
	for _, forge := range []dashboard.Forge{dashboard.ForgeGitHub, dashboard.ForgeForgejo} {
		reader, repos, creds, ok, serr := followedForgeReader[dashboard.RunnerReader](ctx, deps, forge)
		if serr != nil {
			return nil, serr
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
	}
	slices.SortStableFunc(all, func(a, b dashboard.OfflineRunner) int { return a.OfflineSince.Compare(b.OfflineSince) })

	out := make([]OfflineRunner, 0, len(all))
	for _, o := range all {
		out = append(out, OfflineRunner{
			Forge: o.Forge, Repo: o.Repo, Name: o.Name, URL: o.URL, OfflineSince: o.OfflineSince.UTC(),
			NoRunnerOnline: o.NoRunnerOnline,
		})
	}

	return out, nil
}
