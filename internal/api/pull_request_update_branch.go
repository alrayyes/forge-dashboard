package api

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// handlePullRequestUpdateBranch merges the named pull request's base
// branch into its own head branch — dashboard.BranchUpdater's own
// UpdateBranch decides how, per forge, and whether the forge finished it
// inline or only scheduled it. Follows the same shape
// handlePullRequestMerge already established.
func handlePullRequestUpdateBranch(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		t, ok := readActionTarget(w, r)
		if !ok {
			return
		}
		if refuseIfNotAllowed(r.Context(), w, deps, dashboard.ActionUpdateBranch, t.req.Forge, t.req.FullName, t.req.Number, "") {
			return
		}
		src, _, ok := forgeSource(w, r, deps, t.req.Forge)
		if !ok {
			return
		}
		updater, ok := capabilityOf[dashboard.BranchUpdater](w, src, t.req.Forge, "doesn't support updating pull request branches")
		if !ok {
			return
		}

		accepted, err := updater.UpdateBranch(r.Context(), t.owner, t.name, t.req.Number)
		recordForgeWrite(r.Context(), deps, forgeWrite{operation: "update_branch", forge: t.req.Forge, repo: t.req.FullName, number: t.req.Number, err: err})
		if err != nil {
			slog.Warn("pull request branch update failed", "forge", t.req.Forge, "repo", t.req.FullName, "number", t.req.Number, "error", err)
			// The board first: the client reads it the moment the answer lands.
			confirmNamedConflict(deps, t.req.Forge, t.req.FullName, t.req.Number, err)
			recordUpToDate(deps, t.req.Forge, t.req.FullName, t.req.Number, err)
			writeActionRefusal(r.Context(), w, updater, dashboard.PullRequestActionUpdateBranch, t.owner, t.name, t.req.Number, err)

			return
		}

		// Accepted or done inline, the pull request carries the request until
		// a snapshot shows it no longer behind (#982).
		deps.Service.RecordUpdateRequest(dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number)

		if accepted {
			w.WriteHeader(http.StatusAccepted)

			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// confirmNamedConflict shows a refused update's conflict as confirmed when the
// forge named it. Nothing on the forge changed, so no fetch would say so by
// itself. A 409 that names no conflict proves nothing and is left alone.
func confirmNamedConflict(deps Deps, forge, fullName string, number int, err error) {
	if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok && clientErr.ConflictNamed {
		deps.Service.RecordConflictConfirmed(dashboard.Forge(forge), fullName, number)
	}
}

// recordUpToDate clears Behind on the board when the forge refused an Update
// branch because the branch has nothing to catch up on. The forge has just
// answered whether the branch is behind, and the row said it was (#7716).
func recordUpToDate(deps Deps, forge, fullName string, number int, err error) {
	refusal := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionUpdateBranch, err, nil)
	if refusal.Code == dashboard.ActionAlreadyUpToDate {
		deps.Service.RecordUpToDate(dashboard.Forge(forge), fullName, number)
	}
}
