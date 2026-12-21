package api

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// pullRequestChecksResponse is what the MCP check tools return.
type pullRequestChecksResponse struct {
	Checks []dashboard.Check `json:"checks"`
	// ReadAt is when the read the list comes from began, in RFC 3339. The web
	// endpoint always sets it, so a list from the kept copy says how old it is.
	ReadAt string `json:"readAt,omitempty"`
}

// resolvePullRequestChecksFor lists every individual job/check run against the
// named pull request's head commit for u: it resolves which source answers and
// has dashboard.PullRequestChecker do the per-forge fetch. Shared by
// the check stream and the MCP get_pull_request_checks tool so the two can't
// drift. The *statusError carries the status a failure maps to.
func resolvePullRequestChecksFor(ctx context.Context, deps Deps, forge, fullName string, number int) ([]dashboard.Check, *statusError) {
	checks, _, serr := readPullRequestChecks(ctx, deps, forge, fullName, number)

	return checks, serr
}

// readPullRequestChecks is resolvePullRequestChecksFor that also says when the
// read began. A good read is kept (#6580), whoever asked for it.
func readPullRequestChecks(ctx context.Context, deps Deps, forge, fullName string, number int) ([]dashboard.Check, time.Time, *statusError) {
	owner, name, ok := splitFullName(fullName)
	if !ok {
		return nil, time.Time{}, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}

	src, _, serr := lookupForgeSource(ctx, deps, forge)
	if serr != nil {
		return nil, time.Time{}, serr
	}
	checker, serr := capabilityFor[dashboard.PullRequestChecker](src, forge, "doesn't support listing pull request checks")
	if serr != nil {
		return nil, time.Time{}, serr
	}

	basis, hasBasis := pullRequestChecksBasis(deps, dashboard.Forge(forge), fullName, number)
	began := time.Now()
	checks, err := checker.ListChecks(ctx, owner, name, number)
	if err != nil {
		warnReadFailed("pull request checks fetch failed", src, owner, name, "forge", forge, "repo", fullName, "number", number, "error", err)

		return nil, time.Time{}, forgeReadErrorFor(ctx, deps, src, owner, name, err)
	}

	read := dashboard.WithFacts(checks)
	// Only recorded: what is returned is what the read said.
	deps.Service.CompareChecks(dashboard.Forge(forge), fullName, number, read, began)

	listed := dashboard.WithLog(dashboard.LogSource{Forge: dashboard.Forge(forge), FullName: fullName}, read)
	if hasBasis {
		deps.Service.KeepChecks(dashboard.Forge(forge), fullName, number, basis, listed, began)
	}

	return listed, began, nil
}

// pullRequestChecksBasis is what a read of the pull request's checks made now
// would be made against: its head commit and the signature of its board row,
// the one the check stream lists again on. False where the board has no such
// pull request or no head commit for it, and then nothing is kept.
func pullRequestChecksBasis(deps Deps, forge dashboard.Forge, fullName string, number int) (dashboard.CheckBasis, bool) {
	snap := deps.Service.Get()
	sig, found := rowSignature(snap, checkSubject{Kind: subjectPullRequest, Forge: string(forge), FullName: fullName, Number: number})
	if !found {
		return dashboard.CheckBasis{}, false
	}
	for _, pr := range snap.PullRequests {
		if pr.Forge == forge && pr.Repo == fullName && pr.Number == number {
			return dashboard.CheckBasis{Head: pr.HeadSHA, Signature: sig}, pr.HeadSHA != ""
		}
	}

	return dashboard.CheckBasis{}, false
}

// handlePullRequestChecks serves a pull request's job list over HTTP: a live
// read, or with cached=true the kept copy alone, never the forge. Where no kept
// copy is good it answers 404, the miss the details dialogs answer with, so a
// dialog opens from what is kept and reads live when there is none.
func handlePullRequestChecks(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		number, err := strconv.Atoi(q.Get("number"))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("number must be an integer"))

			return
		}
		if _, _, ok := splitFullName(q.Get("fullName")); !ok {
			writeJSON(w, http.StatusBadRequest, errorBody(`fullName must be "owner/repo"`))

			return
		}
		if cachedOnly(r) {
			writeKeptChecks(w, r, deps, q.Get("forge"), q.Get("fullName"), number)

			return
		}
		checks, began, serr := readPullRequestChecks(r.Context(), deps, q.Get("forge"), q.Get("fullName"), number)
		if serr != nil {
			serr.write(w, r)

			return
		}
		writeJSON(w, http.StatusOK, pullRequestChecksResponse{Checks: checks, ReadAt: began.UTC().Format(time.RFC3339Nano)})
	}
}

// keptPullRequestChecks is the kept copy of the pull request's checks when it
// is still good, and false in every other case. It never reaches the forge.
func keptPullRequestChecks(deps Deps, forge, fullName string, number int) (dashboard.KeptChecks, bool) {
	if deps.Service == nil {
		return dashboard.KeptChecks{}, false
	}
	basis, ok := pullRequestChecksBasis(deps, dashboard.Forge(forge), fullName, number)
	if !ok {
		return dashboard.KeptChecks{}, false
	}

	return deps.Service.KeptChecks(dashboard.Forge(forge), fullName, number, basis)
}

func writeKeptChecks(w http.ResponseWriter, r *http.Request, deps Deps, forge, fullName string, number int) {
	if kept, ok := keptPullRequestChecks(deps, forge, fullName, number); ok {
		writeJSON(w, http.StatusOK, pullRequestChecksResponse{Checks: kept.Checks, ReadAt: kept.ReadAt.UTC().Format(time.RFC3339Nano)})

		return
	}
	markProbeMiss(r.Context())
	writeJSON(w, http.StatusNotFound, errorBody("no read of these checks is good to answer with"))
}
