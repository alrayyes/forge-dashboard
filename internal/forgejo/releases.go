package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// RowsTakeStoredReleases says that a default-branch read here brings no latest
// release: the rows take it from the releases ListReleases and the webhook
// stored, so showing it costs no further read.
func (c *Client) RowsTakeStoredReleases() bool { return true }

// ListReleases returns every release and pre-release of the repository, drafts
// left out, following every page. A repository with releases turned off
// answers 404, and has none.
func (c *Client) ListReleases(ctx context.Context, owner, name string) ([]dashboard.PublishedRelease, error) {
	c = c.withContext(ctx)
	path := fmt.Sprintf("/repos/%s/%s/releases", owner, name)
	opt := gitea.ListReleasesOptions{PageSize: pageLimit}
	var out []dashboard.PublishedRelease
	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListReleases(owner, name, opt)
		if resp != nil && resp.Response != nil && resp.StatusCode == http.StatusNotFound {
			c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, string(dashboard.ForgeErrorNotFound))

			return nil, nil
		}
		if err != nil {
			return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, r := range batch {
			if r.IsDraft || r.PublishedAt.IsZero() {
				continue
			}
			out = append(out, dashboard.PublishedRelease{
				Forge: dashboard.ForgeForgejo, Repo: owner + "/" + name, ID: r.ID,
				Tag: r.TagName, Name: r.Title, URL: r.HTMLURL,
				PublishedAt: r.PublishedAt.UTC(), Prerelease: r.IsPrerelease,
				Summary: dashboard.ReleaseSummary(r.Note),
				Refs:    dashboard.ReleaseReferences(dashboard.ForgeForgejo, owner+"/"+name, r.HTMLURL, r.Note),
			})
		}
		if resp.NextPage == 0 {
			return out, nil
		}
		opt.Page = resp.NextPage
	}
}
