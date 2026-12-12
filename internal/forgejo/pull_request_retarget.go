package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// PullRequestBase implements dashboard.PullRequestRetargeter: the branch
// owner/name#number targets now.
func (c *Client) PullRequestBase(ctx context.Context, owner, name string, number int) (string, error) {
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	pr, resp, err := c.sdk.GetPullRequest(owner, name, int64(number))
	if err != nil {
		return "", c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)
	if pr.Base == nil {
		return "", nil
	}

	return pr.Base.Ref, nil
}

// RetargetPullRequest implements dashboard.PullRequestRetargeter: points
// owner/name#number at base through the edit-pull-request route, which takes a
// base on every Forgejo the dashboard supports. The base is read first to
// skip a needless write and its rate-limit hit when the forge has already
// moved the child, as it can; a pull request already on base is left alone.
// Either way the time is noted for ReadStackMemberChecks. It is held in memory,
// so a restart inside the settle window loses it, and the checks then read as
// the forge shows them.
func (c *Client) RetargetPullRequest(ctx context.Context, owner, name string, number int, base string) (bool, error) {
	current, err := c.PullRequestBase(ctx, owner, name, number)
	if err != nil {
		return false, err
	}
	if current == base {
		// The forge moved the child itself, and restarts its checks for that
		// as it would for the edit below. Note the time the same way.
		c.retargeted.Store(stackKey(owner, name, number), time.Now())

		return false, nil
	}
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodPatch, "url", path)
	_, resp, err := c.sdk.EditPullRequest(owner, name, int64(number), gitea.EditPullRequestOption{Base: base})
	if err != nil {
		return true, c.forgejoError(ctx, http.MethodPatch, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodPatch, path, resp.StatusCode, requestlog.OutcomeSuccess)
	c.retargeted.Store(stackKey(owner, name, number), time.Now())

	return true, nil
}
