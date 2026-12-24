package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// ReadClosedIssues returns the issues of repos ("owner/name") that closed
// since the given time. The forge filters by last update, so a comment on an
// old issue brings it back too, and the ledger keeps only what is inside its
// window. Forgejo's issue carries no close reason, so every close is
// CloseUnknown: "not planned" can't be told from "completed" here. One repo
// failing fails the read, so the caller's cursor holds and the span is asked
// again.
func (c *Client) ReadClosedIssues(ctx context.Context, repos []string, since time.Time) ([]dashboard.ClosedIssue, error) {
	c = c.withContext(ctx)

	return readClosedOf(repos, "issues", func(owner, name string) ([]dashboard.ClosedIssue, error) {
		return c.readClosedIssuesOf(ctx, owner, name, since)
	})
}

// readClosedOf reads each of repos ("owner/name") in turn. what names the kind
// of thing, for the log.
func readClosedOf[T any](repos []string, what string, read func(owner, name string) ([]T, error)) ([]T, error) {
	var out []T
	for _, full := range repos {
		owner, name, ok := strings.Cut(full, "/")
		if !ok {
			slog.Warn("closed "+what+": not an owner/name repository", "repo", full)

			continue
		}
		items, err := read(owner, name)
		if err != nil {
			return nil, err
		}
		out = append(out, items...)
	}

	return out, nil
}

// readClosedIssuesOf follows every page of one repo's closed issues.
func (c *Client) readClosedIssuesOf(ctx context.Context, owner, name string, since time.Time) ([]dashboard.ClosedIssue, error) {
	var out []dashboard.ClosedIssue
	err := c.eachClosed(ctx, owner, name, gitea.IssueTypeIssue, since, func(i *gitea.Issue) {
		out = append(out, dashboard.ClosedIssue{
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
			CloseReason:     dashboard.CloseUnknown,
		})
	})

	return out, err
}

// eachClosed follows every page of one repo's closed issues, or pull requests,
// calling keep once for each that has a close time.
func (c *Client) eachClosed(ctx context.Context, owner, name string, kind gitea.IssueType, since time.Time, keep func(*gitea.Issue)) error {
	path := fmt.Sprintf("/repos/%s/%s/issues", owner, name)
	opt := gitea.ListIssueOption{State: gitea.StateClosed, Type: kind, Since: since, PageSize: pageLimit}
	seen := map[int64]struct{}{}
	for {
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		batch, resp, err := c.sdk.ListRepoIssues(owner, name, opt)
		if err != nil {
			return c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
		for _, i := range batch {
			if _, repeat := seen[i.Index]; repeat || i.Closed == nil {
				continue
			}
			seen[i.Index] = struct{}{}
			keep(i)
		}
		if resp.NextPage == 0 {
			return nil
		}
		opt.Page = resp.NextPage
	}
}
