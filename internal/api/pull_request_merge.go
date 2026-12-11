package api

import (
	"context"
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

		err := merger.MergePullRequest(r.Context(), t.owner, t.name, t.req.Number, req.ExpectedHeadSHA)
		recordForgeWrite(r.Context(), deps, forgeWrite{operation: "merge", forge: t.req.Forge, repo: t.req.FullName, number: t.req.Number, err: err})
		if err != nil {
			slog.Warn("pull request merge failed", "forge", t.req.Forge, "repo", t.req.FullName, "number", t.req.Number, "error", err)
			writeActionRefusal(r.Context(), w, merger, dashboard.PullRequestActionMerge, t.owner, t.name, t.req.Number, err)

			return
		}

		deps.Service.MarkMerged(dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number)
		if !req.DeleteBranch {
			w.WriteHeader(http.StatusNoContent)

			return
		}

		deletion := deleteMergedBranch(r.Context(), src, t)
		writeJSON(w, http.StatusOK, map[string]branchDeletionBody{
			"branchDeletion": {Outcome: string(deletion.Outcome), Reason: string(deletion.Reason)},
		})
	}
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
