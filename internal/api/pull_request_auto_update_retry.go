package api

import (
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// handlePullRequestAutoUpdateRetry implements POST
// /api/v1/pull-requests/auto-update/retry. It answers before the forge does:
// the outcome reaches the client on the dashboard stream.
func handlePullRequestAutoUpdateRetry(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req pullRequestActionRequest
		if !decodeActionBody(w, r, &req) {
			return
		}
		if field, serr := pullRequestTargetProblem(req.Forge, req.FullName, req.Number); serr != nil {
			if field != "" {
				writeJSON(w, serr.status, fieldErrorBody(field, serr.message))
			} else {
				serr.write(w, r)
			}

			return
		}

		forge := dashboard.Forge(req.Forge)
		if _, found := deps.Service.FindPullRequest(forge, req.FullName, req.Number); !found {
			writeAutoUpdateRetryRefusal(w, http.StatusNotFound, "That pull request isn't on the dashboard any more.")

			return
		}
		if !deps.Service.RetryAutoUpdate(r.Context(), forge, req.FullName, req.Number) {
			writeAutoUpdateRetryRefusal(w, http.StatusConflict, "This pull request has no failed automatic update to retry.")

			return
		}
		w.WriteHeader(http.StatusAccepted)
	}
}

// The row shows the refusal, so it goes in `message` (ActionError).
func writeAutoUpdateRetryRefusal(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, actionErrorBody{Error: message, Code: string(dashboard.ActionUnknown), Message: message})
}
