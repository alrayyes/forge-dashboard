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

// SetMilestoneState implements dashboard.MilestoneStateSetter. number is the
// milestone's id, as ListMilestones reports it. The other fields of the edit
// stay empty, which Forgejo reads as "leave it".
func (c *Client) SetMilestoneState(ctx context.Context, owner, name string, number int, state dashboard.MilestoneState) error {
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/milestones/%d", owner, name, number)
	slog.Debug("forgejo request", "method", http.MethodPatch, "url", path)
	forgeState := gitea.StateType(state)
	_, resp, err := c.sdk.EditMilestone(owner, name, int64(number), gitea.EditMilestoneOption{State: &forgeState})
	if err != nil {
		return issuePermission(c.forgejoError(ctx, http.MethodPatch, path, resp, err))
	}
	c.recordRequest(ctx, http.MethodPatch, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return nil
}
