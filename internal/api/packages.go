package api

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// Packages matches components.schemas.Packages.
type Packages struct {
	Packages []dashboard.PublishedPackage `json:"packages"`
}

// handlePackages serves the package versions webhooks reported, newest first.
// The page decides which belong to a release. It is for a signed-in session
// only, like the other lists the page reads after a stream notice.
func handlePackages(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		packages, err := deps.SettingsStore.PublishedPackages(r.Context())
		if err != nil {
			slog.Error("listing packages failed", "error", err)
			(&statusError{status: http.StatusInternalServerError, message: "could not read packages"}).write(w, r)

			return
		}
		serveSessionList(w, r, nil, Packages{Packages: packages})
	}
}

// applyPackageDelivery stores the package version a delivery carries, or drops
// it when the forge says it was deleted. It logs no payload detail beyond the
// repository.
func applyPackageDelivery(ctx context.Context, store *settings.Store, c *dashboard.RepoChange) {
	if c == nil || c.Package == nil {
		return
	}
	pkg := *c.Package
	if c.PackageGone {
		if err := store.RemovePublishedPackage(ctx, pkg); err != nil {
			slog.Warn("removing a package failed", "forge", c.Forge, "repo", c.Repo, "error", err)
		}

		return
	}
	if pkg.At.IsZero() {
		pkg.At = time.Now().UTC()
	}
	if err := store.RecordPublishedPackage(ctx, pkg); err != nil {
		slog.Warn("storing a package failed", "forge", c.Forge, "repo", c.Repo, "error", err)
	}
}
