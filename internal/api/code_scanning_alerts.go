package api

import (
	"context"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// CodeScanningAlerts matches components.schemas.CodeScanningAlerts.
type CodeScanningAlerts struct {
	Alerts []dashboard.CodeScanningAlert `json:"alerts"`
}

// handleCodeScanningAlerts serves the open code scanning alerts of the followed
// repositories. It is for a signed-in session only: MCP, API tokens, the
// snapshot and the logs never carry them.
func handleCodeScanningAlerts(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		alerts, serr := readFollowedCodeScanningAlerts(r.Context(), deps)
		serveSessionList(w, r, serr, CodeScanningAlerts{Alerts: alerts})
	}
}

// readFollowedCodeScanningAlerts reads the alerts of every GitHub repository
// the board follows. No GitHub connection, or a source that can't read them,
// has none. Forgejo has no code scanning.
func readFollowedCodeScanningAlerts(ctx context.Context, deps Deps) ([]dashboard.CodeScanningAlert, *statusError) {
	reader, repos, ok, serr := followedGitHubReader[dashboard.CodeScanningAlertReader](ctx, deps)
	if !ok {
		return []dashboard.CodeScanningAlert{}, serr
	}

	return dashboard.ReadCodeScanningAlerts(ctx, reader, repos), nil
}
