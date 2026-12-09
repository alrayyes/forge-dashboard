package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
)

// installationShowRequest matches components.schemas.InstallationShowRequest.
type installationShowRequest struct {
	ShowOnBoard *bool `json:"showOnBoard"`
}

// InstallationShowResponse matches components.schemas.InstallationShowResponse.
type InstallationShowResponse struct {
	ID          int64 `json:"id"`
	ShowOnBoard bool  `json:"showOnBoard"`
}

// handleInstallationShowPut answers PUT /api/v1/settings/installations/{id}:
// the "Show on board" tick on a saved installation. It applies at once, since
// the running sources are rebuilt before the answer (#4588).
func handleInstallationShowPut(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || id <= 0 {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid installation id"))

			return
		}

		var req installationShowRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.ShowOnBoard == nil {
			writeJSON(w, http.StatusBadRequest, errorBody("showOnBoard is required"))

			return
		}

		found, err := deps.SettingsStore.SetInstallationHidden(r.Context(), id, !*req.ShowOnBoard)
		if err != nil {
			slog.Error("could not save an installation's board choice")
			writeJSON(w, http.StatusInternalServerError, errorBody("could not save the installation"))

			return
		}
		if !found {
			writeJSON(w, http.StatusNotFound, errorBody("installation not saved"))

			return
		}

		// The choice is saved: the browser leaving mustn't stop the rebuild.
		if err := rebuildSources(context.WithoutCancel(r.Context()), deps); err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("saved, but the board could not be rebuilt"))

			return
		}

		writeJSON(w, http.StatusOK, InstallationShowResponse{ID: id, ShowOnBoard: *req.ShowOnBoard})
	}
}
