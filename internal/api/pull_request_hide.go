package api

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// maxHideDays is the longest a pull request can be hidden for a number of days.
// A hide with no end is the way to keep one hidden longer.
const maxHideDays = 365

// pullRequestHideRequest matches components.schemas.PullRequestHideRequest.
// Days is a pointer so a missing value (hide until restored) differs from 0.
type pullRequestHideRequest struct {
	Forge    string `json:"forge"`
	FullName string `json:"fullName"`
	Number   int    `json:"number"`
	Days     *int   `json:"days"`
}

// readHiddenTarget reads and checks which pull request is asked about, and
// answers 400 itself when it can't. A hide is a local write: nothing
// here touches a forge, so it needs no credentials and no forge source.
func readHiddenTarget(w http.ResponseWriter, r *http.Request) (pullRequestHideRequest, bool) {
	var req pullRequestHideRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

		return req, false
	}
	if overBound(w, bound{"fullName", req.FullName, maxRepoFullNameLen}) {
		return req, false
	}
	if _, _, ok := splitFullName(req.FullName); !ok {
		writeJSON(w, http.StatusBadRequest, errorBody(`fullName must be "owner/repo"`))

		return req, false
	}
	if refuseUnknownForge(w, req.Forge) {
		return req, false
	}
	if req.Number < 1 || req.Number > maxPullRequestNumber {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("number", "number must be a pull request number"))

		return req, false
	}

	return req, true
}

// handlePullRequestHide implements POST /api/v1/pull-requests/hide (#841): a pure
// local write to settings.Store, like ignoring a repo. A repeat call with a new
// choice replaces the old one.
func handlePullRequestHide(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, ok := readHiddenTarget(w, r)
		if !ok {
			return
		}
		if refuseDependencyHide(r.Context(), w, deps, req) {
			return
		}
		var until time.Time
		if req.Days != nil {
			if *req.Days < 1 || *req.Days > maxHideDays {
				writeJSON(w, http.StatusBadRequest, fieldErrorBody("days", "days must be between 1 and 365"))

				return
			}
			until = time.Now().AddDate(0, 0, *req.Days)
		}

		if err := deps.SettingsStore.HidePullRequest(r.Context(), req.Forge, req.FullName, req.Number, until); err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not save"))

			return
		}
		// A stream reads what to hide when it sends, so it has to be told.
		deps.Service.Republish()
		w.WriteHeader(http.StatusNoContent)
	}
}

// refuseDependencyHide answers 409 and reports true when req names a
// Dependabot or Renovate pull request (#7345). Closing is how both bots are told
// not to offer an update again, so hiding one would only leave it open and out
// of sight. A pull request the dashboard doesn't hold can't be told apart, so
// it is not refused: the board ignores a hide on one that turns out to be a
// dependency pull request.
func refuseDependencyHide(ctx context.Context, w http.ResponseWriter, deps Deps, req pullRequestHideRequest) bool {
	pr, found := deps.Service.FindPullRequest(dashboard.Forge(req.Forge), req.FullName, req.Number)
	if !found {
		return false
	}
	authors, err := deps.SettingsStore.RenovateAuthors(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, errorBody("could not read the Renovate authors"))

		return true
	}
	if dashboard.KindOf(pr, authors) != dashboard.KindDependency {
		return false
	}
	writeJSON(w, http.StatusConflict, errorBody("a Dependabot or Renovate pull request can't be hidden; close it instead"))

	return true
}

// handlePullRequestUnhide implements POST /api/v1/pull-requests/unhide, the
// reverse of handlePullRequestHide. Idempotent.
func handlePullRequestUnhide(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, ok := readHiddenTarget(w, r)
		if !ok {
			return
		}

		if err := deps.SettingsStore.UnhidePullRequest(r.Context(), req.Forge, req.FullName, req.Number); err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not save"))

			return
		}
		// A stream reads what to hide when it sends, so it has to be told.
		deps.Service.Republish()
		rereadRestoredRepo(r.Context(), deps, req)
		w.WriteHeader(http.StatusNoContent)
	}
}

// rereadRestoredRepo reads the restored pull request's repo in full, without
// holding up the answer. The periodic refresh leaves a hidden pull request
// unread (#6484), so its row may be old until something reads it. The read
// outlives the request; a failure shows at the next refresh.
func rereadRestoredRepo(ctx context.Context, deps Deps, req pullRequestHideRequest) {
	owner, name, ok := splitFullName(req.FullName)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(apistats.WithKind(context.WithoutCancel(ctx), apistats.KindUserAction), issueRereadTimeout)
	go func() {
		defer cancel()
		deps.Service.RefreshRepo(ctx, dashboard.Forge(req.Forge), owner, name, req.FullName)
	}()
}
