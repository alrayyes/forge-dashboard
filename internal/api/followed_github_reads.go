package api

import (
	"context"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// serveSessionList answers a read made for a signed-in person only: never
// cached, and never in the snapshot, the stream or the logs.
func serveSessionList(w http.ResponseWriter, r *http.Request, serr *statusError, body any) {
	if serr != nil {
		serr.write(w, r)

		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, body)
}

// followedGitHubReader finds the GitHub source and the GitHub repositories the
// board follows, as owner/name, leaving out one ignored for pull requests, as
// the Branches page does. It reports false where there is nothing to ask: no
// GitHub connection, or a source that can't read what R reads. Forgejo has no
// counterpart for these reads.
func followedGitHubReader[R any](ctx context.Context, deps Deps) (reader R, repos []string, ok bool, serr *statusError) {
	reader, repos, _, ok, serr = followedForgeReader[R](ctx, deps, dashboard.ForgeGitHub)

	return reader, repos, ok, serr
}

// followedForgeReader is followedGitHubReader for either forge. It also gives
// the settings the source was built from, for the forge's address.
func followedForgeReader[R any](ctx context.Context, deps Deps, forge dashboard.Forge) (reader R, repos []string, creds settings.Credentials, ok bool, serr *statusError) {
	src, creds, serr := lookupForgeSource(ctx, deps, string(forge))
	if serr != nil {
		if serr.status >= http.StatusInternalServerError {
			return reader, nil, creds, false, serr
		}

		return reader, nil, creds, false, nil
	}
	reader, ok = src.(R)
	if !ok {
		return reader, nil, creds, false, nil
	}

	snap, _ := followedSnapshot(ctx, deps)
	ignored := loadBoardSettings(ctx, deps).ignored
	for _, repo := range snap.Repos {
		if repo.Forge == forge && !ignored[settings.WebhookDeliveryKey(string(repo.Forge), repo.FullName)].PRs {
			repos = append(repos, repo.FullName)
		}
	}

	return reader, repos, creds, true, nil
}
