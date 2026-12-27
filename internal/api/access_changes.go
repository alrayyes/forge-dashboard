package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// AccessChanges matches components.schemas.AccessChanges.
type AccessChanges struct {
	Changes []dashboard.AccessChange `json:"changes"`
}

// handleAccessChanges serves the deploy keys, collaborators and public
// repositories, the dismissed ones marked hidden. It is for a signed-in session only:
// MCP, API tokens, the snapshot and the logs never carry them.
func handleAccessChanges(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		changes, err := deps.SettingsStore.AccessChanges(r.Context())
		var hides needsYouHides
		if err == nil {
			hides, err = loadHides(r.Context(), deps)
		}
		if err != nil {
			slog.Error("listing access changes failed", "error", err)
			(&statusError{status: http.StatusInternalServerError, message: "could not read access changes", cause: err}).write(w, r)

			return
		}
		for i := range changes {
			hides.mark(&changes[i].Hiding, settings.HiddenAccessChange, changes[i].Forge, changes[i].Repo)
		}
		serveSessionList(w, r, nil, AccessChanges{Changes: changes})
	}
}

// handleAccessChangeDismissal dismisses, or with restore set brings back, the
// access change in the path.
func handleAccessChangeDismissal(deps Deps, restore bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		var err error
		if restore {
			err = deps.SettingsStore.RestoreAccessChange(r.Context(), id)
		} else {
			err = deps.SettingsStore.DismissAccessChange(r.Context(), id)
		}
		switch {
		case errors.Is(err, settings.ErrNotFound):
			(&statusError{status: http.StatusNotFound, message: "no such access change"}).write(w, r)
		case err != nil:
			slog.Error("changing an access change failed", "error", err)
			(&statusError{status: http.StatusInternalServerError, message: "could not save the change", cause: err}).write(w, r)
		default:
			// The count leaves dismissed changes out, so a stream has to be told.
			if deps.Service != nil {
				deps.Service.Republish()
			}
			w.WriteHeader(http.StatusNoContent)
		}
	}
}

// applyAccessDelivery stores the access change a delivery carries, or forgets
// the one it undoes. It logs no payload detail: a title or account name isn't
// for a log.
func applyAccessDelivery(ctx context.Context, store *settings.Store, c *dashboard.RepoChange) {
	if c == nil {
		return
	}
	if c.AccessGone != "" {
		if err := store.RemoveAccessChange(ctx, c.AccessGone); err != nil {
			slog.Warn("forgetting an access change failed", "forge", c.Forge, "repo", c.Repo, "error", err)
		}
	}
	if c.Access == nil {
		return
	}
	access := *c.Access
	if access.At.IsZero() {
		access.At = time.Now().UTC()
	}
	if err := store.RecordAccessChange(ctx, access); err != nil {
		slog.Warn("storing an access change failed", "forge", c.Forge, "repo", c.Repo, "error", err)
	}
}
