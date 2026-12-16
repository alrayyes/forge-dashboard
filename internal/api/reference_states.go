package api

import (
	"encoding/json"
	"math"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// maxReferenceStates bounds one request, as the spec's maxItems does.
const maxReferenceStates = 200

// maxReferenceRepoLen bounds a repo name, as the spec's maxLength does.
const maxReferenceRepoLen = 200

type referenceStatesRequest struct {
	Items []referenceRef `json:"items"`
}

type referenceRef struct {
	Forge  dashboard.Forge `json:"forge"`
	Repo   string          `json:"repo"`
	Number int             `json:"number"`
}

type referenceStateItem struct {
	Forge  dashboard.Forge          `json:"forge"`
	Repo   string                   `json:"repo"`
	Number int                      `json:"number"`
	State  dashboard.ReferenceState `json:"state"`
}

// handleReferenceStates matches POST /api/v1/references/states: what is
// already held of where each issue or pull request stands. It reads no forge,
// so a long list of numbers costs no request (#6151).
func handleReferenceStates(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req referenceStatesRequest
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("the body must be {\"items\": [{forge, repo, number}]}"))

			return
		}
		if len(req.Items) > maxReferenceStates {
			writeJSON(w, http.StatusBadRequest, errorBody("ask for at most "+strconv.Itoa(maxReferenceStates)+" items at a time"))

			return
		}

		if !validReferences(req.Items) {
			writeJSON(w, http.StatusBadRequest, errorBody("every item needs a known forge, a repo of 1 to 200 characters and a number from 1 to 2147483647"))

			return
		}

		refs := make([]dashboard.Reference, len(req.Items))
		for i, it := range req.Items {
			refs[i] = dashboard.Reference{Forge: it.Forge, Repo: it.Repo, Number: it.Number}
		}
		var closed []dashboard.ClosedIssue
		if deps.ClosedIssues != nil {
			closed = deps.ClosedIssues.List(time.Now())
		}
		resolved := dashboard.ResolveReferenceStates(refs, deps.Service.Get(), closed, func(ref dashboard.Reference) dashboard.ReferenceState {
			return keptReferenceState(r, deps, ref)
		})

		items := make([]referenceStateItem, len(resolved))
		for i, rr := range resolved {
			items[i] = referenceStateItem{Forge: rr.Forge, Repo: rr.Repo, Number: rr.Number, State: rr.State}
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
	}
}

// validReferences holds every item to the limits the spec declares.
func validReferences(items []referenceRef) bool {
	return !slices.ContainsFunc(items, func(it referenceRef) bool {
		return !it.Forge.Valid() || it.Repo == "" || len(it.Repo) > maxReferenceRepoLen ||
			it.Number < 1 || it.Number > math.MaxInt32
	})
}

// keptReferenceState is what the last kept read of an issue's dialog says of
// it, when the server can still vouch for that read. A pull request opened
// through the issue dialog answers with its own state, merged included.
func keptReferenceState(r *http.Request, deps Deps, ref dashboard.Reference) dashboard.ReferenceState {
	id := strconv.Itoa(ref.Number)
	dref := settings.DetailsRef{Forge: string(ref.Forge), Kind: "issue", Repo: ref.Repo, ID: id}
	details, readAt, ok := keptDetails(r.Context(), deps, dref, issueFreshness)
	if !ok || !vouchedFor(deps.Service, dref, readAt) {
		return dashboard.ReferenceUnknown
	}
	if details.Kind == dashboard.ItemKindPullRequest && details.PullRequest != nil {
		return dashboard.ReferenceState(details.PullRequest.State)
	}
	switch details.State {
	case dashboard.IssueStateOpen:
		return dashboard.ReferenceOpen
	case dashboard.IssueStateClosed:
		return dashboard.ReferenceClosed
	default:
		return dashboard.ReferenceUnknown
	}
}
