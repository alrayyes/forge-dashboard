package github

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// SetMilestoneState implements dashboard.MilestoneStateSetter. Only the state
// is sent, so the title, description and due date stay. GitHub takes Issues or
// Pull requests write access for this.
func (c *Client) SetMilestoneState(ctx context.Context, owner, name string, number int, state dashboard.MilestoneState) error {
	path := fmt.Sprintf("/repos/%s/%s/milestones/%d", owner, name, number)
	slog.Debug("github request", "method", http.MethodPatch, "url", path)
	_, resp, err := c.restClient.Issues.EditMilestone(ctx, owner, name, number, &ghsdk.Milestone{State: new(string(state))})
	if err != nil {
		return issuePermission(asClientError(c.restError(ctx, http.MethodPatch, path, resp, err)))
	}
	c.recordRESTSuccess(ctx, http.MethodPatch, path, resp)

	return nil
}
