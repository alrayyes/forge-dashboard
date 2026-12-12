package api

import (
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// handleReleaseDetails serves one published release's title and notes, for the
// Main branches page's release dialog. A GET that fetches on demand and writes
// nothing, never part of the snapshot.
func handleReleaseDetails(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		tag := r.URL.Query().Get("tag")
		if tag == "" {
			writeJSON(w, http.StatusBadRequest, errorBody("tag is required"))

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
		detailer, serr := capabilityFor[dashboard.ReleaseDetailer](src, forge, "doesn't support reading releases")
		if serr != nil {
			serr.write(w)

			return
		}

		ref := settings.DetailsRef{Forge: forge, Kind: "release", Repo: fullName, ID: tag}
		details, serr := readDetails(r.Context(), deps, ref, cachedOnly(r), releaseFreshness, func() (dashboard.ReleaseDetails, *statusError) {
			details, err := detailer.GetReleaseDetails(r.Context(), owner, name, tag)
			if err != nil {
				warnReadFailed("release details fetch failed", src, owner, name, "forge", forge, "repo", fullName, "tag", tag, "error", err)

				return details, forgeReadErrorFor(r.Context(), deps, src, owner, name, err)
			}

			return details, nil
		})
		if serr != nil {
			serr.write(w)

			return
		}

		writeJSON(w, http.StatusOK, details)
	}
}
