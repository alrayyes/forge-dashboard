package api

import (
	"context"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// resolveDeploymentHistoryFor reads one environment's recent deployments from
// the forge. Shared by handleDeploymentHistory and the MCP
// get_deployment_history tool so the two can't drift.
func resolveDeploymentHistoryFor(ctx context.Context, deps Deps, forge, fullName, environment string) (dashboard.DeploymentHistory, *statusError) {
	var none dashboard.DeploymentHistory
	if environment == "" {
		return none, &statusError{status: http.StatusBadRequest, message: "environment is required"}
	}
	owner, name, ok := splitFullName(fullName)
	if !ok {
		return none, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}
	src, _, serr := lookupForgeSource(ctx, deps, forge)
	if serr != nil {
		return none, serr
	}
	historian, serr := capabilityFor[dashboard.DeploymentHistorian](src, forge, "doesn't support reading deployments")
	if serr != nil {
		return none, serr
	}

	history, err := historian.GetDeploymentHistory(ctx, owner, name, environment)
	if err != nil {
		warnReadFailed("deployment history fetch failed", src, owner, name, "forge", forge, "repo", fullName, "environment", environment, "error", err)

		return none, forgeReadErrorFor(ctx, deps, src, owner, name, err)
	}

	return history, nil
}

// handleDeploymentHistory serves resolveDeploymentHistoryFor over HTTP. A GET
// that fetches on demand and writes nothing, never part of the snapshot.
func handleDeploymentHistory(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		history, serr := resolveDeploymentHistoryFor(r.Context(), deps, q.Get("forge"), q.Get("fullName"), q.Get("environment"))
		if serr != nil {
			serr.write(w, r)

			return
		}

		writeJSON(w, http.StatusOK, history)
	}
}
