package github

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"

	ghsdk "github.com/google/go-github/v75/github"
)

// PullRequestBase implements dashboard.PullRequestRetargeter: the branch
// owner/name#number targets now.
func (c *Client) PullRequestBase(ctx context.Context, owner, name string, number int) (string, error) {
	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	pr, resp, err := c.restClient.PullRequests.Get(ctx, owner, name, number)
	if err != nil {
		return "", asClientError(c.restError(ctx, http.MethodGet, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

	return pr.GetBase().GetRef(), nil
}

// RetargetPullRequest implements dashboard.PullRequestRetargeter. GitHub
// retargets a child itself when its parent's branch is deleted after a merge,
// so the base is read first and a pull request already on base is left alone.
// One still on the old branch, because that branch was kept, is pointed at
// base through the edit route.
func (c *Client) RetargetPullRequest(ctx context.Context, owner, name string, number int, base string) (bool, error) {
	current, err := c.PullRequestBase(ctx, owner, name, number)
	if err != nil {
		return false, err
	}
	if current == base {
		return false, nil
	}

	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("github request", "method", http.MethodPatch, "url", path)
	_, resp, err := c.restClient.PullRequests.Edit(ctx, owner, name, number, &ghsdk.PullRequest{Base: &ghsdk.PullRequestBranch{Ref: &base}})
	if err != nil {
		return true, asClientError(c.restError(ctx, http.MethodPatch, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodPatch, path, resp)

	return true, nil
}
