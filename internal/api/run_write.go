package api

import (
	"context"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// runRequest names one Actions run of a tracked repository. A run, not a job:
// neither forge acts on a single job of a workflow.
type runRequest struct {
	Forge    string `json:"forge"`
	FullName string `json:"fullName"`
	RunID    int64  `json:"runId"`
	// Number is the pull request the write was made from, when it was made
	// from one. Optional: 0 names none.
	Number int `json:"number"`
	// HeadSHA is the commit the person looked at, for a write that is pinned to
	// one.
	HeadSHA string `json:"expectedHeadSha"`
}

// runWrite is one thing a person can ask the forge to do to a run. C is the
// capability a source needs for it.
type runWrite[C any] struct {
	// operation names the write in the server's events.
	operation string
	action    dashboard.PullRequestAction
	// unsupported follows the forge's name in the refusal for a source
	// without C.
	unsupported string
	// failed is the log line of a write the forge refused.
	failed string
	// pinned requires the request to name the commit.
	pinned bool
	call   func(c C, ctx context.Context, owner, name string, req runRequest) error
}

// handleRunWrite asks the forge for rw on the named run, and answers 204 once
// the forge has accepted. The route is keyed by repository and run rather than
// by pull request, so a pull request's allowed actions can't guard it.
//
// It is never queued for a rate-limit reset: by then the run may be a different
// one, started by a newer push, and the person decides again.
func handleRunWrite[C any](deps Deps, rw runWrite[C]) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req runRequest
		if !decodeActionBody(w, r, &req) {
			return
		}
		if !validRunAndPin(w, rw.pinned, req) {
			return
		}
		t, ok := validateActionTarget(w, pullRequestActionRequest{Forge: req.Forge, FullName: req.FullName, Number: req.Number})
		if !ok {
			return
		}

		src, _, ok := forgeSource(w, r, deps, req.Forge)
		if !ok {
			return
		}
		capability, ok := capabilityOf[C](w, src, req.Forge, rw.unsupported)
		if !ok {
			return
		}

		if !trackedRepository(r.Context(), deps, req.Forge, req.FullName) {
			const msg = "That repository isn't tracked by the dashboard."
			writeJSON(w, http.StatusNotFound, actionErrorBody{Error: "that repository isn't tracked", Code: string(dashboard.ActionUnknown), Message: msg})

			return
		}

		err := rw.call(capability, r.Context(), t.owner, t.name, req)
		recordForgeWrite(r.Context(), deps, forgeWrite{operation: rw.operation, forge: req.Forge, repo: req.FullName, number: req.Number, run: req.RunID, err: err})
		if err != nil {
			slog.Warn(rw.failed, "forge", req.Forge, "repo", req.FullName, "run", req.RunID, "error", err)
			writeActionRefusal(r.Context(), w, nil, rw.action, t.owner, t.name, 0, err)

			return
		}

		rereadRunning(deps, dashboard.Forge(req.Forge), req.FullName, req.Number)
		w.WriteHeader(http.StatusNoContent)
	}
}

// validRunAndPin answers 400 for a run that isn't one, and for a missing or
// oversized commit.
func validRunAndPin(w http.ResponseWriter, pinned bool, req runRequest) bool {
	if req.RunID <= 0 {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("runId", "runId must be a positive run id"))

		return false
	}
	if pinned && req.HeadSHA == "" {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("expectedHeadSha", "expectedHeadSha is required"))

		return false
	}

	return !overBound(w, bound{"expectedHeadSha", req.HeadSHA, maxHeadSHALength})
}
