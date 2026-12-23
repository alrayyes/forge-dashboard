package api

import (
	"context"
	"net/http"
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// resolvePullRequestDetailsFor reads one pull request's description, comments
// and reactions for u (#1506): it resolves which source answers, has
// dashboard.PullRequestDetailer do the per-forge fetch, and adds the release
// notes for a release pull request. Shared by handlePullRequestDetails and the
// MCP get_pull_request_details tool so the two can't drift. The *statusError
// carries the HTTP status the handler answers with.
func resolvePullRequestDetailsFor(ctx context.Context, deps Deps, forge, fullName string, number int, cached bool) (dashboard.PullRequestDetails, *statusError) {
	details, serr := readPullRequestDetailsFor(ctx, deps, forge, fullName, number, cached)
	if serr != nil {
		return details, serr
	}
	// Set on the way out, so a kept or held read says it too.
	details.ShippedIn = deps.Service.Shipped().For(dashboard.Forge(forge), fullName, number)

	return details, nil
}

func readPullRequestDetailsFor(ctx context.Context, deps Deps, forge, fullName string, number int, cached bool) (dashboard.PullRequestDetails, *statusError) {
	owner, name, ok := splitFullName(fullName)
	if !ok {
		return dashboard.PullRequestDetails{}, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}

	src, _, serr := lookupForgeSource(ctx, deps, forge)
	if serr != nil {
		return dashboard.PullRequestDetails{}, serr
	}
	detailer, serr := capabilityFor[dashboard.PullRequestDetailer](src, forge, "doesn't support reading pull request details")
	if serr != nil {
		return dashboard.PullRequestDetails{}, serr
	}

	ref := settings.DetailsRef{Forge: forge, Kind: "pull-request", Repo: fullName, ID: strconv.Itoa(number)}
	if cached {
		if held, ok := heldPullRequestFor(ctx, deps, ref, number); ok {
			return held, nil
		}
	}

	return readDetails(ctx, deps, ref, cached, prFreshness, func() (dashboard.PullRequestDetails, *statusError) {
		details, err := detailer.GetPullRequestDetails(ctx, owner, name, number)
		if err != nil {
			warnReadFailed("pull request details fetch failed", src, owner, name, "forge", forge, "repo", fullName, "number", number, "error", err)

			return details, forgeReadErrorFor(ctx, deps, src, owner, name, err)
		}
		details.ReleaseNotes = releaseNotesOf(deps, dashboard.Forge(forge), fullName, number, details.Description)
		linkCommenters(details.Comments, dashboard.Forge(forge), boardWebBase(deps, dashboard.Forge(forge), fullName))

		return details, nil
	}, func(d dashboard.PullRequestDetails) ([]dashboard.DetailsComment, bool) {
		return d.Comments, d.CommentsTruncated
	})
}

// heldPullRequestFor answers a kept-only read, where nothing was kept, from the
// description a delivery stated: no forge read, and never current, since the
// reactions were not read. The comments are the ones the deliveries wrote once
// the record proves them complete; until then the answer is partial and lists
// none. ok is false where none is held or a read
// is kept, which answers as before.
func heldPullRequestFor(ctx context.Context, deps Deps, ref settings.DetailsRef, number int) (dashboard.PullRequestDetails, bool) {
	if _, _, kept := keptDetails(ctx, deps, ref, prFreshness); kept {
		return dashboard.PullRequestDetails{}, false
	}
	held, ok := deps.Service.HeldItem(dashboard.Forge(ref.Forge), ref.Repo, dashboard.ItemPullRequest, number)
	if !ok {
		return dashboard.PullRequestDetails{}, false
	}
	description := held.Description()
	comments, whole := deps.Service.HeldComments(dashboard.Forge(ref.Forge), ref.Repo, dashboard.ItemPullRequest, number)
	if whole {
		linkCommenters(comments, dashboard.Forge(ref.Forge), boardWebBase(deps, dashboard.Forge(ref.Forge), ref.Repo))
	} else {
		comments = []dashboard.DetailsComment{}
	}

	return dashboard.PullRequestDetails{
		Description:  description,
		Comments:     comments,
		CommentCount: len(comments),
		ReleaseNotes: releaseNotesOf(deps, dashboard.Forge(ref.Forge), ref.Repo, number, description),
		Partial:      !whole,
	}, true
}

// handlePullRequestDetails serves resolvePullRequestDetailsFor over HTTP. A GET
// that fetches on demand and writes nothing, so it takes
// a query string, and it is never part of the snapshot, so a thread nobody opens
// costs no budget.
func handlePullRequestDetails(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		number, err := strconv.Atoi(r.URL.Query().Get("number"))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("number must be an integer"))

			return
		}

		details, serr := resolvePullRequestDetailsFor(r.Context(), deps, r.URL.Query().Get("forge"), r.URL.Query().Get("fullName"), number, cachedOnly(r))
		if serr != nil {
			serr.write(w, r)

			return
		}

		writeJSON(w, http.StatusOK, details)
	}
}

// releaseNotesOf is the description again when the board holds the pull request
// as a release one: a release-please pull request's description is the
// changelog it publishes. Nil for any other kind, for an empty description, and for a pull
// request the board doesn't list, since the kind is the board's rule and not worth a second
// copy here.
func releaseNotesOf(deps Deps, forge dashboard.Forge, fullName string, number int, description dashboard.DetailsBody) *dashboard.DetailsBody {
	pr, found := deps.Service.FindPullRequest(forge, fullName, number)
	if !found || dashboard.KindOf(pr, nil) != dashboard.KindRelease || description.Text == "" {
		return nil
	}
	notes := description

	return &notes
}
