package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// retargetSettle is how long after this app moves a pull request's base its
// checks read as pending. Forgejo may or may not start the workflows again for
// a base change, and nothing on the commit says which, so the window gives a
// rerun time to begin. A run that began in it is then what is read.
var retargetSettle = 60 * time.Second

func stackKey(owner, name string, number int) string {
	return fmt.Sprintf("%s/%s#%d", owner, name, number)
}

// ReadStackMember implements dashboard.StackMemberReader: one read of the pull
// request. Forgejo's mergeable flag is false for a conflict and also while its
// merge check runs, so a conflict is never reported from it: the merge itself
// is refused with the reason if there is one. Whether auto-merge is armed is
// in the timeline, see ReadStackMemberArmed.
func (c *Client) ReadStackMember(ctx context.Context, owner, name string, number int) (dashboard.StackMemberState, error) {
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/pulls/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
	pr, resp, err := c.sdk.GetPullRequest(owner, name, int64(number))
	if err != nil {
		return dashboard.StackMemberState{}, c.forgejoError(ctx, http.MethodGet, path, resp, err)
	}
	c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, requestlog.OutcomeSuccess)

	st := dashboard.StackMemberState{
		Merged: pr.HasMerged,
		Closed: pr.State == gitea.StateClosed && !pr.HasMerged,
	}
	if pr.Base != nil {
		st.Base = pr.Base.Ref
	}
	if pr.Head != nil {
		st.HeadSHA = pr.Head.Sha
	}

	return st, nil
}

// ReadStackMemberArmed implements dashboard.StackMemberArmedReader.
func (c *Client) ReadStackMemberArmed(ctx context.Context, owner, name string, number int) (bool, error) {
	scheduled, _, err := c.scheduledMerge(ctx, owner, name, int64(number))

	return scheduled, err
}

// ReadStackMemberChecks implements dashboard.StackMemberReader. A pull request
// whose base this app moved within retargetSettle is pending whatever its
// statuses say, as they may be those of before the move.
func (c *Client) ReadStackMemberChecks(ctx context.Context, owner, name string, number int, member dashboard.StackMemberState) (dashboard.CIStatus, error) {
	if at, ok := c.retargeted.Load(stackKey(owner, name, number)); ok {
		if time.Since(at.(time.Time)) < retargetSettle {
			return dashboard.CIPending, nil
		}
		c.retargeted.Delete(stackKey(owner, name, number))
	}
	reading, err := c.ciStatus(ctx, owner, name, member.HeadSHA, member.Base)
	if err != nil {
		return dashboard.CINone, err
	}

	return reading.state, nil
}
