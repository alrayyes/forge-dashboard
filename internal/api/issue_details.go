package api

import (
	"net/http"
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// handleIssueDetails serves one issue's description, comments and reactions,
// the sibling of handlePullRequestDetails. A GET that fetches on demand and
// writes nothing, never part of the snapshot, so a thread nobody opens costs
// no budget.
func handleIssueDetails(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		number, err := strconv.Atoi(r.URL.Query().Get("number"))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("number must be an integer"))

			return
		}
		forge, fullName := r.URL.Query().Get("forge"), r.URL.Query().Get("fullName")
		owner, name, ok := splitFullName(fullName)
		if !ok {
			writeJSON(w, http.StatusBadRequest, errorBody(`fullName must be "owner/repo"`))

			return
		}

		src, _, serr := lookupForgeSource(r.Context(), deps, forge)
		if serr != nil {
			serr.write(w)

			return
		}
		detailer, serr := capabilityFor[dashboard.IssueDetailer](src, forge, "doesn't support reading issue details")
		if serr != nil {
			serr.write(w)

			return
		}

		ref := settings.DetailsRef{Forge: forge, Kind: "issue", Repo: fullName, ID: strconv.Itoa(number)}
		details, serr := readDetails(r.Context(), deps, ref, cachedOnly(r), issueFreshness, func() (dashboard.IssueDetails, *statusError) {
			details, err := detailer.GetIssueDetails(r.Context(), owner, name, number)
			if err != nil {
				warnReadFailed("issue details fetch failed", src, owner, name, "forge", forge, "repo", fullName, "number", number, "error", err)

				return details, forgeReadErrorFor(r.Context(), deps, src, owner, name, err)
			}

			return shapeIssueDetails(details, dashboard.Forge(forge), boardWebBase(deps, dashboard.Forge(forge), fullName), fullName, number), nil
		})
		if serr != nil {
			serr.write(w)

			return
		}
		// Set on the way out, so a kept read says it too.
		caps, _ := dashboard.CapabilitiesOf(dashboard.Forge(forge))
		details.CloseReasonSupported = caps.IssueCloseReasons && details.Kind != dashboard.ItemKindPullRequest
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
