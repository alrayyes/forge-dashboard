package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// closedPullRequestsReply matches components.schemas.ClosedPullRequests.
type closedPullRequestsReply struct {
	WindowDays int                           `json:"windowDays"`
	Filling    bool                          `json:"filling"`
	Items      []dashboard.ClosedPullRequest `json:"items"`
}

// handleClosedPullRequests serves the pull requests closed in the last 90 days
// from the ledger the polls and deliveries fill. It reads no forge. The list is
// long and changes rarely, so it carries an ETag.
func handleClosedPullRequests(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body bytes.Buffer
		if err := json.NewEncoder(&body).Encode(resolveClosedPullRequestsFor(r.Context(), deps)); err != nil {
			serverError(w, r, err, "could not write closed pull requests")

			return
		}
		sum := sha256.Sum256(body.Bytes())
		etag := `"` + hex.EncodeToString(sum[:16]) + `"`
		w.Header().Set("ETag", etag)
		w.Header().Set("Cache-Control", "private, no-cache")
		if r.Header.Get("If-None-Match") == etag {
			w.WriteHeader(http.StatusNotModified)

			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(body.Bytes())
	}
}

// resolveClosedPullRequestsFor is the reply handleClosedPullRequests serves.
func resolveClosedPullRequestsFor(ctx context.Context, deps Deps) closedPullRequestsReply {
	reply := closedPullRequestsReply{
		WindowDays: int(dashboard.ClosedIssueWindow / (24 * time.Hour)),
		Items:      []dashboard.ClosedPullRequest{},
	}
	if deps.ClosedPullRequests != nil {
		reply.Filling = deps.ClosedPullRequests.IsFilling()
		reply.Items = shownClosedPullRequests(ctx, deps, deps.ClosedPullRequests.List(time.Now()))
	}

	return reply
}

// shownClosedPullRequests leaves out what the open list leaves out: a
// repository ignored for pull requests, and one the board no longer lists, such
// as a hidden installation's. A forge the board lists nothing for yet, right
// after a start, keeps its items.
func shownClosedPullRequests(ctx context.Context, deps Deps, items []dashboard.ClosedPullRequest) []dashboard.ClosedPullRequest {
	ignored, err := deps.SettingsStore.IgnoredRepos(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load ignored repos for closed pull requests", degradedIgnoredRepos, err)
	}
	listed := map[string]bool{}
	forges := map[dashboard.Forge]bool{}
	for _, repo := range deps.Service.Get().Repos {
		listed[settings.WebhookDeliveryKey(string(repo.Forge), repo.FullName)] = true
		forges[repo.Forge] = true
	}

	return slices.DeleteFunc(items, func(p dashboard.ClosedPullRequest) bool {
		key := settings.WebhookDeliveryKey(string(p.Forge), p.Repo)

		return ignored[key].PRs || forges[p.Forge] && !listed[key]
	})
}
