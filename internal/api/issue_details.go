package api

import (
	"context"
	"net/http"
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// resolveIssueDetailsFor reads one issue's description, comments and reactions
// for u: it resolves which source answers, has dashboard.IssueDetailer do the
// per-forge fetch and shapes the result. Shared by handleIssueDetails and the
// MCP get_issue_details tool so the two can't drift. The *statusError carries
// the HTTP status the handler answers with.
func resolveIssueDetailsFor(ctx context.Context, deps Deps, forge, fullName string, number int, cached bool) (dashboard.IssueDetails, *statusError) {
	owner, name, ok := splitFullName(fullName)
	if !ok {
		return dashboard.IssueDetails{}, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}

	src, _, serr := lookupForgeSource(ctx, deps, forge)
	if serr != nil {
		return dashboard.IssueDetails{}, serr
	}
	detailer, serr := capabilityFor[dashboard.IssueDetailer](src, forge, "doesn't support reading issue details")
	if serr != nil {
		return dashboard.IssueDetails{}, serr
	}

	ref := settings.DetailsRef{Forge: forge, Kind: "issue", Repo: fullName, ID: strconv.Itoa(number)}
	if cached {
		if held, ok := heldIssueFor(ctx, deps, ref, number); ok {
			held.ShippedIn = deps.Service.Shipped().For(dashboard.Forge(forge), fullName, number)

			return held, nil
		}
	}
	details, serr := readDetails(ctx, deps, ref, cached, issueFreshness, func() (dashboard.IssueDetails, *statusError) {
		details, err := detailer.GetIssueDetails(ctx, owner, name, number)
		if err != nil {
			warnReadFailed("issue details fetch failed", src, owner, name, "forge", forge, "repo", fullName, "number", number, "error", err)

			return details, forgeReadErrorFor(ctx, deps, src, owner, name, err)
		}

		return shapeIssueDetails(details, dashboard.Forge(forge), boardWebBase(deps, dashboard.Forge(forge), fullName), fullName, number), nil
	}, func(d dashboard.IssueDetails) ([]dashboard.DetailsComment, bool) {
		return d.Comments, d.CommentsTruncated
	})
	if serr != nil {
		return dashboard.IssueDetails{}, serr
	}
	// Set on the way out, so a kept read says it too.
	caps, _ := dashboard.CapabilitiesOf(dashboard.Forge(forge))
	details.CloseReasonSupported = caps.IssueCloseReasons && details.Kind != dashboard.ItemKindPullRequest
	details.ShippedIn = deps.Service.Shipped().For(dashboard.Forge(forge), fullName, number)

	return details, nil
}

// heldIssueFor is heldPullRequestFor for an issue: the description and state a
// delivery stated, with the comments the deliveries wrote once the record proves
// them complete, else marked partial with none. No reference is claimed.
func heldIssueFor(ctx context.Context, deps Deps, ref settings.DetailsRef, number int) (dashboard.IssueDetails, bool) {
	if _, _, kept := keptDetails(ctx, deps, ref, issueFreshness); kept {
		return dashboard.IssueDetails{}, false
	}
	held, ok := deps.Service.HeldItem(dashboard.Forge(ref.Forge), ref.Repo, dashboard.ItemIssueRow, number)
	if !ok {
		return dashboard.IssueDetails{}, false
	}
	caps, _ := dashboard.CapabilitiesOf(dashboard.Forge(ref.Forge))
	comments, whole := deps.Service.HeldComments(dashboard.Forge(ref.Forge), ref.Repo, dashboard.ItemIssueRow, number)
	if whole {
		linkCommenters(comments, dashboard.Forge(ref.Forge), boardWebBase(deps, dashboard.Forge(ref.Forge), ref.Repo))
	} else {
		comments = []dashboard.DetailsComment{}
	}

	return dashboard.IssueDetails{
		Kind:                 dashboard.ItemKindIssue,
		State:                held.State,
		CloseReasonSupported: caps.IssueCloseReasons,
		Description:          held.Description(),
		Comments:             comments,
		CommentCount:         len(comments),
		References:           []dashboard.ItemReference{},
		Partial:              !whole,
	}, true
}

// handleIssueDetails serves resolveIssueDetailsFor over HTTP, the sibling of
// handlePullRequestDetails. A GET that fetches on demand and writes nothing,
// never part of the snapshot, so a thread nobody opens costs no budget.
func handleIssueDetails(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		number, err := strconv.Atoi(r.URL.Query().Get("number"))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("number must be an integer"))

			return
		}

		details, serr := resolveIssueDetailsFor(r.Context(), deps, r.URL.Query().Get("forge"), r.URL.Query().Get("fullName"), number, cachedOnly(r))
		if serr != nil {
			serr.write(w, r)

			return
		}

		writeJSON(w, http.StatusOK, details)
	}
}

// shapeIssueDetails gives a read's people and references the addresses this
// dashboard shows them at.
func shapeIssueDetails(details dashboard.IssueDetails, forge dashboard.Forge, base, fullName string, number int) dashboard.IssueDetails {
	linkCommenters(details.Comments, forge, base)
	if pr := details.PullRequest; pr != nil {
		copied := *pr
		if pr.Author != nil {
			linked := *pr.Author
			linked.URL = dashboard.ProfileURL(forge, base, linked.Login)
			copied.Author = &linked
		}
		copied.URL = dashboard.PullRequestURL(forge, base, fullName, number)
		details.PullRequest = &copied
	}
	details.References = withPageURLs(details.References)

	return details
}

// withPageURLs returns refs with the address that opens each on this
// dashboard, and an empty list rather than nil.
func withPageURLs(refs []dashboard.ItemReference) []dashboard.ItemReference {
	out := make([]dashboard.ItemReference, 0, len(refs))
	for _, ref := range refs {
		ref.PageURL = dashboard.ReferencePageURL(ref)
		out = append(out, ref)
	}

	return out
}
