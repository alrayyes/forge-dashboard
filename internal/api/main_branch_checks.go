package api

import (
	"context"
	"log/slog"
	"net/http"
	"slices"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// resolveMainBranchChecksFor lists every job/check of the newest pipeline on the
// named repository's default branch. It is the branch twin of
// resolvePullRequestChecksFor and shares its response shape, so the pipeline
// panel that renders one renders the other. Shared by the check stream
// and the MCP get_main_branch_checks tool so the two can't drift.
func resolveMainBranchChecksFor(ctx context.Context, deps Deps, forge, fullName string) ([]dashboard.Check, *statusError) {
	owner, name, ok := splitFullName(fullName)
	if !ok {
		return nil, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}

	src, _, serr := lookupForgeSource(ctx, deps, forge)
	if serr != nil {
		return nil, serr
	}
	checker, serr := capabilityFor[dashboard.DefaultBranchChecker](src, forge, "doesn't support listing default branch checks")
	if serr != nil {
		return nil, serr
	}

	checks, err := checker.ListDefaultBranchChecks(ctx, owner, name)
	if err != nil {
		warnReadFailed("default branch checks fetch failed", src, owner, name, "forge", forge, "repo", fullName, "error", err)

		return nil, &statusError{status: clientErrorStatus(err), message: readFailureMessage(src, owner, name, err)}
	}
	if checks == nil {
		checks = []dashboard.Check{}
	}

	// Only the newest run of each workflow, as the row counts them; an older
	// run stays reachable by its link.
	return dashboard.WithLog(dashboard.LogSource{Forge: dashboard.Forge(forge), FullName: fullName}, dashboard.WithFacts(dashboard.NewestRuns(checks))), nil
}

// trackedMainBranch finds fullName's row among the ones the user's Main
// branches page shows, so the rerun route can't be aimed at a repository the
// dashboard doesn't follow. The row also names the default branch, which saves
// the forge a lookup.
func trackedMainBranch(ctx context.Context, deps Deps, forge, fullName string) (dashboard.MainBranch, bool) {
	rows := resolveMainBranchesFor(ctx, deps).Branches
	i := slices.IndexFunc(rows, func(b dashboard.MainBranch) bool {
		return string(b.Forge) == forge && b.FullName == fullName
	})
	if i < 0 {
		return dashboard.MainBranch{}, false
	}

	return rows[i], true
}

// handleMainBranchRerunChecks asks the forge to rerun the failed jobs of the
// newest pipeline on the named repository's default branch: the branch twin of
// handlePullRequestRerunChecks. It answers 204 once the forge has queued them.
func handleMainBranchRerunChecks(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		t, ok := readActionTarget(w, r)
		if !ok {
			return
		}
		req := t.req
		owner, name := t.owner, t.name

		src, _, ok := forgeSource(w, r, deps, req.Forge)
		if !ok {
			return
		}
		rerunner, ok := capabilityOf[dashboard.DefaultBranchRerunner](w, src, req.Forge, "doesn't support rerunning default branch checks")
		if !ok {
			return
		}

		row, tracked := trackedMainBranch(r.Context(), deps, req.Forge, req.FullName)
		if !tracked {
			writeJSON(w, http.StatusNotFound, errorBody("that repository's default branch isn't tracked"))

			return
		}

		err := rerunner.RerunFailedDefaultBranchChecks(r.Context(), owner, name, row.Branch)
		recordForgeWrite(r.Context(), deps, forgeWrite{operation: string(dashboard.PullRequestActionRerunBranchChecks), forge: req.Forge, repo: req.FullName, err: err})
		if err != nil {
			slog.Warn("default branch checks rerun failed", "forge", req.Forge, "repo", req.FullName, "error", err)
			writeActionRefusal(r.Context(), w, nil, dashboard.PullRequestActionRerunBranchChecks, owner, name, 0, err)

			return
		}

		w.WriteHeader(http.StatusNoContent)
	}
}
