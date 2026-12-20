package api

import (
	"context"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// SecretAlerts matches components.schemas.SecretAlerts.
type SecretAlerts struct {
	Alerts []dashboard.SecretAlert `json:"alerts"`
}

// handleSecretAlerts serves the open secret scanning alerts of the followed
// repositories. It is for a signed-in session only: MCP, API tokens, the
// snapshot and the logs never carry them.
func handleSecretAlerts(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		alerts, serr := readFollowedSecretAlerts(r.Context(), deps)
		if serr != nil {
			serr.write(w)

			return
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, SecretAlerts{Alerts: alerts})
	}
}

// readFollowedSecretAlerts reads the alerts of every GitHub repository the
// board follows. No GitHub connection, or a source that can't read them, has
// none. Forgejo has no secret scanning.
func readFollowedSecretAlerts(ctx context.Context, deps Deps) ([]dashboard.SecretAlert, *statusError) {
	none := []dashboard.SecretAlert{}
	src, _, serr := lookupForgeSource(ctx, deps, string(dashboard.ForgeGitHub))
	if serr != nil {
		if serr.status >= http.StatusInternalServerError {
			return none, serr
		}

		return none, nil
	}
	reader, ok := src.(dashboard.SecretAlertReader)
	if !ok {
		return none, nil
	}

	snap, _ := followedSnapshot(ctx, deps)
	ignored := loadBoardSettings(ctx, deps).ignored
	var repos []string
	for _, repo := range snap.Repos {
		if repo.Forge == dashboard.ForgeGitHub && !ignored[settings.WebhookDeliveryKey(string(repo.Forge), repo.FullName)].PRs {
			repos = append(repos, repo.FullName)
		}
	}

	return dashboard.ReadSecretAlerts(ctx, reader, repos), nil
}
