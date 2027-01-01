package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

var errUnknownPage = errors.New("page must be pullRequests or bots")

// pageAutoUpdateRequest matches components.schemas.PageAutoUpdateRequest.
type pageAutoUpdateRequest struct {
	Page    dashboard.Page `json:"page"`
	Enabled *bool          `json:"enabled"`
}

// pageAutoUpdateState matches components.schemas.PageAutoUpdate.
type pageAutoUpdateState struct {
	PullRequests bool `json:"pullRequests"`
	Bots         bool `json:"bots"`
}

// setPageAutoUpdateFor is the write behind
// PUT /api/v1/pull-requests/auto-update/pages and the set_page_auto_update MCP
// tool.
// The outcome is nil unless the Bots page was turned on.
func setPageAutoUpdateFor(ctx context.Context, deps Deps, page dashboard.Page, enabled bool) (*dashboard.PageTurnOn, error) {
	if page != dashboard.PagePullRequests && page != dashboard.PageBots {
		return nil, errUnknownPage
	}
	if err := deps.SettingsStore.SetPageAutoUpdate(ctx, page, enabled); err != nil {
		return nil, fmt.Errorf("set the page auto-update: %w", err)
	}
	recordPageAutoUpdate(ctx, deps, page, enabled)
	deps.Service.Republish()
	// Turning it on acts on what is already behind, not at the next refresh.
	if !enabled {
		return nil, nil //nolint:nilnil // nothing to report
	}
	if page == dashboard.PageBots {
		outcome := deps.Service.TurnOnBotsPage(ctx)

		return &outcome, nil
	}
	deps.Service.WriteSoon(ctx)

	return nil, nil //nolint:nilnil // nothing to report
}

// recordPageAutoUpdate keeps who turned a page's setting on or off.
func recordPageAutoUpdate(ctx context.Context, deps Deps, page dashboard.Page, enabled bool) {
	if deps.ServerEvents == nil {
		return
	}
	code := "disabled"
	if enabled {
		code = "enabled"
	}
	var actor string
	if u, ok := auth.UserFromContext(ctx); ok {
		actor = u.Username
	}
	// The recorder is a buffer that never blocks and never fails.
	_ = deps.ServerEvents.Record(context.WithoutCancel(ctx), serverevent.Event{
		At: time.Now(), Type: serverevent.TypeAutomation, Severity: serverevent.SeverityInfo,
		Subject: "page_auto_update", Code: code, Actor: actor,
		Attrs: map[string]string{"page": string(page), "initiator": "user"},
	})
}

// handlePageAutoUpdate implements PUT /api/v1/pull-requests/auto-update/pages:
// keep every pull request on a page up to date. A local write, like the
// repository defaults; the pass that follows does the forge writes.
func handlePageAutoUpdate(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req pageAutoUpdateRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

			return
		}
		if req.Enabled == nil {
			writeJSON(w, http.StatusBadRequest, errorBody("enabled is required"))

			return
		}
		outcome, err := setPageAutoUpdateFor(r.Context(), deps, req.Page, *req.Enabled)
		switch {
		case errors.Is(err, errUnknownPage):
			writeJSON(w, http.StatusBadRequest, errorBody(err.Error()))
		case err != nil:
			serverError(w, r, err, "could not save")
		case outcome != nil:
			writeJSON(w, http.StatusOK, outcome)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}
}
