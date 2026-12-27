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
	return handleHideable(deps, settings.HiddenSecretAlert, readFollowedSecretAlerts,
		func(a *dashboard.SecretAlert) (string, *dashboard.Hiding) { return a.Repo, &a.Hiding },
		func(items []dashboard.SecretAlert) any { return SecretAlerts{Alerts: items} })
}

// readFollowedSecretAlerts reads the alerts of every GitHub repository the
// board follows. No GitHub connection, or a source that can't read them, has
// none. Forgejo has no secret scanning. read is the repositories that answered.
func readFollowedSecretAlerts(ctx context.Context, deps Deps) (alerts []dashboard.SecretAlert, read []string, serr *statusError) {
	return readFollowedList(ctx, deps, listLeakedSecrets, settings.HiddenSecretAlert, dashboard.ReadSecretAlerts,
		func(a dashboard.SecretAlert) (dashboard.Forge, string, string) {
			return dashboard.ForgeGitHub, a.Repo, a.HideID
		})
}
