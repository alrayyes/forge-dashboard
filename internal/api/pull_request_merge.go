package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// pullRequestActionRequest matches components.schemas.PullRequestActionRequest.
type pullRequestActionRequest struct {
	Forge    string `json:"forge"`
	FullName string `json:"fullName"`
	Number   int    `json:"number"`
}

// pullRequestMergeRequest matches components.schemas.PullRequestMergeRequest.
type pullRequestMergeRequest struct {
	pullRequestActionRequest
	DeleteBranch    bool   `json:"deleteBranch"`
	ExpectedHeadSHA string `json:"expectedHeadSha"`
}

// maxHeadSHALength is a SHA-256 commit ID in hex.
const maxHeadSHALength = 64

// branchDeletionBody matches components.schemas.BranchDeletion.
type branchDeletionBody struct {
	Outcome string `json:"outcome"`
	Reason  string `json:"reason,omitempty"`
}

// readMergeRequest decodes and checks a merge request, answering 400 itself
// when it can't be used.
func readMergeRequest(w http.ResponseWriter, r *http.Request) (pullRequestMergeRequest, actionTarget, bool) {
	var req pullRequestMergeRequest
	if !decodeActionBody(w, r, &req) {
		return req, actionTarget{}, false
	}
	t, ok := validateActionTarget(w, req.pullRequestActionRequest)
	if !ok || overBound(w, bound{"expectedHeadSha", req.ExpectedHeadSHA, maxHeadSHALength}) {
		return req, t, false
	}

	return req, t, true
}

// handlePullRequestMerge merges the named pull request using its repo's
// own configured default merge method — dashboard.PullRequestMerger's own
// MergePullRequest decides how, per forge. Follows the same shape
// handleWebhookEnsure already established for a write to a forge.
func handlePullRequestMerge(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, t, ok := readMergeRequest(w, r)
		if !ok {
			return
		}
		if refuseIfNotAllowed(r.Context(), w, deps, dashboard.ActionMerge, t.req.Forge, t.req.FullName, t.req.Number, req.ExpectedHeadSHA) {
			return
		}
		src, _, ok := forgeSource(w, r, deps, t.req.Forge)
		if !ok {
			return
		}
		merger, ok := capabilityOf[dashboard.PullRequestMerger](w, src, t.req.Forge, "doesn't support merging pull requests")
		if !ok {
			return
		}

		release, first := deps.MergesInFlight.Begin(dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number)
		if !first {
			writeQueueRefusal(w, dashboard.ActionNotMergeable, "This pull request is already being merged.")

			return
		}
		defer release()

		operation, err := mergeOrEnqueue(r.Context(), merger, t, req.ExpectedHeadSHA)
		recordForgeWrite(r.Context(), deps, forgeWrite{operation: operation, forge: t.req.Forge, repo: t.req.FullName, number: t.req.Number, err: err})
		if err != nil {
			slog.Warn("pull request merge failed", "forge", t.req.Forge, "repo", t.req.FullName, "number", t.req.Number, "error", err)
			writeActionRefusal(r.Context(), w, merger, dashboard.PullRequestActionMerge, t.owner, t.name, t.req.Number, err)

			return
		}

		if operation == operationEnqueue {
			// Still open until the queue merges it. Deleting its branch now
			// would take it out of the queue.
			writeJSON(w, http.StatusAccepted, map[string]bool{"queued": true})

			return
		}

		finishMerge(w, r, deps, src, t, req.DeleteBranch)
	}
}

// finishMerge answers a merge that happened: it drops the pull request from
// the board and deletes its source branch when the request asked for that.
func finishMerge(w http.ResponseWriter, r *http.Request, deps Deps, src dashboard.Source, t actionTarget, deleteBranch bool) {
	deps.Service.MarkMerged(dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number)
	dropClosedNotice(deps, dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number)
	if !deleteBranch {
		w.WriteHeader(http.StatusNoContent)

		return
	}

	deletion := deleteMergedBranch(r.Context(), src, t)
	writeJSON(w, http.StatusOK, map[string]branchDeletionBody{
		"branchDeletion": {Outcome: string(deletion.Outcome), Reason: string(deletion.Reason)},
	})
}

const operationEnqueue = "enqueue"

// mergeOrEnqueue merges the pull request and names what that did: a base
// branch with a merge queue takes it into the queue instead, which is not a
// failure.
func mergeOrEnqueue(ctx context.Context, merger dashboard.PullRequestMerger, t actionTarget, expectedHeadSHA string) (string, error) {
	err := merger.MergePullRequest(ctx, t.owner, t.name, t.req.Number, expectedHeadSHA)
	if errors.Is(err, dashboard.ErrMergeQueued) {
		return operationEnqueue, nil
	}

	return "merge", err //nolint:wrapcheck // the refusal the client reads is the forge's own error
}

// deleteMergedBranch asks the source to delete the branch of a pull request
// that has just merged. A source that can't is reported as skipped, since
// the merge is done either way.
func deleteMergedBranch(ctx context.Context, src dashboard.Source, t actionTarget) dashboard.BranchDeletion {
	deleter, ok := src.(dashboard.PullRequestBranchDeleter)
	if !ok {
		return dashboard.BranchDeletion{Outcome: dashboard.BranchSkipped, Reason: dashboard.SkipUnsupported}
	}

	return deleter.DeletePullRequestBranch(ctx, t.owner, t.name, t.req.Number)
}
