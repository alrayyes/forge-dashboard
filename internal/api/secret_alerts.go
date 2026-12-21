package api

import (
	"context"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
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
		serveSessionList(w, r, serr, SecretAlerts{Alerts: alerts})
	}
}

// readFollowedSecretAlerts reads the alerts of every GitHub repository the
// board follows. No GitHub connection, or a source that can't read them, has
// none. Forgejo has no secret scanning.
func readFollowedSecretAlerts(ctx context.Context, deps Deps) ([]dashboard.SecretAlert, *statusError) {
	reader, repos, ok, serr := followedGitHubReader[dashboard.SecretAlertReader](ctx, deps)
	if !ok {
		return []dashboard.SecretAlert{}, serr
	}

	return dashboard.ReadSecretAlerts(ctx, reader, repos), nil
}
