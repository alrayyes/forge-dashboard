package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

const (
	// maxHideItems is how many Needs you items one request may name.
	maxHideItems = 100
	// maxHideIDLen is the longest hideId accepted back.
	maxHideIDLen = 512
)

// needsYouItem matches components.schemas.NeedsYouItem.
type needsYouItem struct {
	Kind     settings.HiddenKind `json:"kind"`
	Forge    string              `json:"forge"`
	FullName string              `json:"fullName"`
	ID       string              `json:"id"`
}

// needsYouHideRequest matches components.schemas.NeedsYouHideRequest, and
// without Days NeedsYouUnhideRequest. Days is a pointer so a missing value
// (hide until restored) differs from 0.
type needsYouHideRequest struct {
	Items []needsYouItem `json:"items"`
	Days  *int           `json:"days"`
}

var hiddenKinds = []settings.HiddenKind{
	settings.HiddenSecretAlert, settings.HiddenVulnerabilityReport, settings.HiddenOfflineRunner,
	settings.HiddenFailedDeployment, settings.HiddenAccessChange, settings.HiddenPushMirror,
	settings.HiddenScheduledFailure, settings.HiddenNotification,
	settings.HiddenExpiringToken, settings.HiddenApproval,
	settings.HiddenMissedSchedule, settings.HiddenInactiveSchedule,
}

// readNeedsYouItems reads and checks which items are asked about, and answers
// 400 itself when it can't. Hiding is a local write, so it needs no forge.
func readNeedsYouItems(w http.ResponseWriter, r *http.Request) (needsYouHideRequest, []settings.HiddenItem, bool) {
	var req needsYouHideRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

		return req, nil, false
	}
	if len(req.Items) < 1 || len(req.Items) > maxHideItems {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("items", "items must name between 1 and 100 items"))

		return req, nil, false
	}
	items := make([]settings.HiddenItem, 0, len(req.Items))
	for _, it := range req.Items {
		if !checkNeedsYouItem(w, it) {
			return req, nil, false
		}
		items = append(items, settings.HiddenItem{Kind: it.Kind, Forge: it.Forge, FullName: it.FullName, ID: it.ID})
	}

	return req, items, true
}

func checkNeedsYouItem(w http.ResponseWriter, it needsYouItem) bool {
	if !slices.Contains(hiddenKinds, it.Kind) {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("kind", "kind is not a kind of Needs you item"))

		return false
	}
	if overBound(w, bound{"fullName", it.FullName, maxRepoFullNameLen}, bound{"id", it.ID, maxHideIDLen}) {
		return false
	}
	if !checkNeedsYouOwner(w, it) {
		return false
	}
	if it.ID == "" {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("id", "id must be the item's hideId"))

		return false
	}

	return !refuseUnknownForge(w, it.Forge)
}

// checkNeedsYouOwner checks what an item belongs to: a repository, or for an
// access token the organization.
func checkNeedsYouOwner(w http.ResponseWriter, it needsYouItem) bool {
	if it.Kind == settings.HiddenExpiringToken {
		if it.FullName == "" || strings.Contains(it.FullName, "/") {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("fullName", "fullName must be the organization's login"))

			return false
		}

		return true
	}
	if _, _, ok := splitFullName(it.FullName); !ok {
		writeJSON(w, http.StatusBadRequest, errorBody(`fullName must be "owner/repo"`))

		return false
	}

	return true
}

// handleNeedsYouHide implements POST /api/v1/needs-you/hide (#8462). A repeat
// call with a new choice replaces the old one.
func handleNeedsYouHide(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, items, ok := readNeedsYouItems(w, r)
		if !ok {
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
		if err := deps.SettingsStore.HideNeedsYou(r.Context(), items, until); err != nil {
			serverError(w, r, err, "could not save")

			return
		}
		// A stream reads what to hide when it sends, so it has to be told.
		deps.Service.Republish()
		w.WriteHeader(http.StatusNoContent)
	}
}

// handleNeedsYouUnhide implements POST /api/v1/needs-you/unhide, the reverse of
// handleNeedsYouHide. Idempotent.
func handleNeedsYouUnhide(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, items, ok := readNeedsYouItems(w, r)
		if !ok {
			return
		}
		if err := deps.SettingsStore.UnhideNeedsYou(r.Context(), items); err != nil {
			serverError(w, r, err, "could not save")

			return
		}
		deps.Service.Republish()
		w.WriteHeader(http.StatusNoContent)
	}
}

// needsYouHides is what is hidden, with when each hide ends, zero for never.
type needsYouHides map[settings.HiddenItem]time.Time

// mark says on h, the item of kind in forge's repo, whether it is hidden.
func (hides needsYouHides) mark(h *dashboard.Hiding, kind settings.HiddenKind, forge dashboard.Forge, repo string) {
	until, ok := hides[settings.HiddenItem{Kind: kind, Forge: string(forge), FullName: repo, ID: h.HideID}]
	if !ok {
		return
	}
	h.Hidden = true
	if !until.IsZero() {
		until = until.UTC()
		h.HiddenUntil = &until
	}
}

type hideRepo struct {
	forge    dashboard.Forge
	fullName string
}

// openItems is the hideIds still open in each repository that a successful read
// answered for. A repository that isn't in it says nothing about what is open.
type openItems map[hideRepo][]string

// listed adds the repositories that answered, with nothing open in them yet.
func (o openItems) listed(forge dashboard.Forge, repos []string) {
	for _, repo := range repos {
		o[hideRepo{forge, repo}] = nil
	}
}

// add names an item of a listed repository as open. One in a repository that
// didn't answer is left out: it came from an earlier read.
func (o openItems) add(forge dashboard.Forge, repo, id string) {
	key := hideRepo{forge, repo}
	if ids, ok := o[key]; ok {
		o[key] = append(ids, id)
	}
}

// loadHides reads what is hidden.
func loadHides(ctx context.Context, deps Deps) (needsYouHides, error) {
	hides, err := deps.SettingsStore.HiddenNeedsYou(ctx, time.Now())

	return hides, err //nolint:wrapcheck // the store already says what failed
}

// forgetResolved drops the hides of kind whose item a successful read no longer
// lists. A failure is logged: the list is still right without it.
func forgetResolved(ctx context.Context, deps Deps, hides needsYouHides, kind settings.HiddenKind, open openItems) {
	var gone []settings.HiddenItem
	for item := range hides {
		if item.Kind != kind {
			continue
		}
		ids, listed := open[hideRepo{dashboard.Forge(item.Forge), item.FullName}]
		if listed && !slices.Contains(ids, item.ID) {
			gone = append(gone, item)
		}
	}
	if err := deps.SettingsStore.ForgetHiddenNeedsYou(ctx, gone); err != nil {
		slog.WarnContext(ctx, "forgetting resolved hidden items failed", "kind", kind, "error", err)
	}
}

// markListed marks the hidden ones of a list just read from the repositories in
// read, and forgets the hides of what those no longer list. of gives an item's
// repository and its hiding fields.
func markListed[T any](ctx context.Context, deps Deps, kind settings.HiddenKind, forge dashboard.Forge, read []string, items []T, of func(*T) (string, *dashboard.Hiding)) error {
	open := openItems{}
	open.listed(forge, read)
	for i := range items {
		repo, h := of(&items[i])
		open.add(forge, repo, h.HideID)
	}
	hides, err := hidesFor(ctx, deps, kind, open)
	if err != nil {
		return err
	}
	for i := range items {
		repo, h := of(&items[i])
		hides.mark(h, kind, forge, repo)
	}

	return nil
}

// handleHideable serves a list read from the followed GitHub repositories,
// marking what the user hid. wrap makes the response body.
func handleHideable[T any](deps Deps, kind settings.HiddenKind, read func(context.Context, Deps) ([]T, []string, *statusError), of func(*T) (string, *dashboard.Hiding), wrap func([]T) any) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		items, repos, serr := read(r.Context(), deps)
		if serr == nil {
			if err := markListed(r.Context(), deps, kind, dashboard.ForgeGitHub, repos, items, of); err != nil {
				serverError(w, r, err, "could not read what is hidden")

				return
			}
		}
		serveSessionList(w, r, serr, wrap(items))
	}
}

// hidesFor is loadHides followed by forgetResolved.
func hidesFor(ctx context.Context, deps Deps, kind settings.HiddenKind, open openItems) (needsYouHides, error) {
	hides, err := loadHides(ctx, deps)
	if err != nil {
		return nil, err
	}
	forgetResolved(ctx, deps, hides, kind, open)

	return hides, nil
}
