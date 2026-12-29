package forgejo

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
)

// milestoneWriteMessage is what a refused close or reopen says.
const milestoneWriteMessage = "Changing a milestone needs the write:issue scope on the token. Add it in Settings."

// milestonePermission puts milestoneWriteMessage on a permission refusal.
func milestonePermission(err error) error {
	if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok && clientErr.Kind == dashboard.ForgeErrorUnauthorized {
		clientErr.PermissionMessage = milestoneWriteMessage
	}

	return err
}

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
		return milestonePermission(c.forgejoError(ctx, http.MethodPatch, path, resp, err))
	}
	c.recordRequest(ctx, http.MethodPatch, path, resp.StatusCode, requestlog.OutcomeSuccess)

	return nil
}
