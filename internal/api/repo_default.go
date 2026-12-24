package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

var errUnknownRepoDefault = errors.New("setting must be autoUpdateBranch or rebaseBots")

// repoDefaultRequest matches components.schemas.RepoDefaultRequest.
type repoDefaultRequest struct {
	Setting dashboard.AutomationSetting `json:"setting"`
	Enabled *bool                       `json:"enabled"`
}

// setRepoDefaultFor is the write behind PUT /api/v1/repos/defaults and the
// set_repo_default MCP tool.
func setRepoDefaultFor(ctx context.Context, deps Deps, setting dashboard.AutomationSetting, enabled bool) error {
	if setting != dashboard.AutomationAutoUpdate && setting != dashboard.AutomationRebaseBots {
		return errUnknownRepoDefault
	}
	if err := deps.SettingsStore.SetRepoDefault(ctx, setting, enabled); err != nil {
		return fmt.Errorf("set the repository default: %w", err)
	}
	deps.Service.Republish()

	return nil
}

// handleRepoDefault implements PUT /api/v1/repos/defaults: the value a repo
// with no choice of its own follows. A local write, like the per-repo ones.
func handleRepoDefault(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req repoDefaultRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

			return
		}
		if req.Enabled == nil {
			writeJSON(w, http.StatusBadRequest, errorBody("enabled is required"))

			return
		}
		err := setRepoDefaultFor(r.Context(), deps, req.Setting, *req.Enabled)
		switch {
		case errors.Is(err, errUnknownRepoDefault):
			writeJSON(w, http.StatusBadRequest, errorBody(err.Error()))
		case err != nil:
			serverError(w, r, err, "could not save")
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}
}
