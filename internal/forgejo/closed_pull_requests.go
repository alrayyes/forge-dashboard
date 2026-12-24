package forgejo

import (
	"context"
	"time"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// ReadClosedPullRequests returns the pull requests of repos ("owner/name") that
// were merged or closed since the given time. It reads them through the issues
// listing, which takes a "since", and whose rows say whether each was merged.
func (c *Client) ReadClosedPullRequests(ctx context.Context, repos []string, since time.Time) ([]dashboard.ClosedPullRequest, error) {
	c = c.withContext(ctx)

	return readClosedOf(repos, "pull requests", func(owner, name string) ([]dashboard.ClosedPullRequest, error) {
		var out []dashboard.ClosedPullRequest
		err := c.eachClosed(ctx, owner, name, gitea.IssueTypePull, since, func(i *gitea.Issue) {
			var merged *time.Time
			if i.PullRequest != nil && i.PullRequest.HasMerged {
				merged = i.PullRequest.Merged
			}
			out = append(out, dashboard.ClosedPullRequest{
				Forge:           dashboard.ForgeForgejo,
				Repo:            owner + "/" + name,
				Number:          int(i.Index),
				Title:           i.Title,
				URL:             i.HTMLURL,
				Author:          posterLogin(i.Poster),
				AuthorAvatarURL: posterAvatarURL(i.Poster),
				Labels:          toLabels(i.Labels),
				CreatedAt:       i.Created,
				ClosedAt:        *i.Closed,
				MergedAt:        merged,
			})
		})

		return out, err
	})
}
