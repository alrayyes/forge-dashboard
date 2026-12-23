package github

import (
	"context"
	"fmt"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// ListReleases returns every release and pre-release of the repository, drafts
// left out, following every page.
func (c *Client) ListReleases(ctx context.Context, owner, name string) ([]dashboard.PublishedRelease, error) {
	path := fmt.Sprintf("/repos/%s/%s/releases", owner, name)
	opts := &ghsdk.ListOptions{PerPage: perPage}
	var out []dashboard.PublishedRelease
	for {
		batch, resp, err := c.restClient.Repositories.ListReleases(ctx, owner, name, opts)
		if err != nil {
			return nil, c.restError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		for _, r := range batch {
			if r.GetDraft() || r.PublishedAt == nil {
				continue
			}
			out = append(out, dashboard.PublishedRelease{
				Forge: dashboard.ForgeGitHub, Repo: owner + "/" + name, ID: r.GetID(),
				Tag: r.GetTagName(), Name: r.GetName(), URL: r.GetHTMLURL(),
				PublishedAt: r.PublishedAt.UTC(), Prerelease: r.GetPrerelease(),
				Summary: dashboard.ReleaseSummary(r.GetBody()),
				Refs:    dashboard.ReleaseReferences(dashboard.ForgeGitHub, owner+"/"+name, r.GetHTMLURL(), r.GetBody()),
			})
		}
		if resp.NextPage == 0 {
			return out, nil
		}
		opts.Page = resp.NextPage
	}
}
