package api

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestPublishActionNames_RenamesTheListAndTheStatus(t *testing.T) {
	t.Parallel()
	listed := []dashboard.ActionAvailability{{Action: dashboard.ActionDependabotRebase, Primary: true}}
	status := &dashboard.Status{Code: dashboard.ActionBehind, Action: dashboard.ActionRenovateRebase}
	row := pullRequestView{AllowedActions: listed, Status: status}

	row.publishActionNames()

	assert.Equal(t, dashboard.ActionName("bot_rebase"), row.AllowedActions[0].Action)
	assert.True(t, row.AllowedActions[0].Primary)
	assert.Equal(t, dashboard.ActionName("bot_rebase"), row.Status.Action)
	assert.Equal(t, dashboard.ActionDependabotRebase, listed[0].Action, "the server's own list is left alone")
	assert.Equal(t, dashboard.ActionRenovateRebase, status.Action)
}
