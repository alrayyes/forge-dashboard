package main

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestHeldRefreshEvents(t *testing.T) {
	t.Parallel()
	c := &captured{}
	resets := time.Date(2030, 1, 2, 3, 4, 5, 0, time.UTC)

	heldRefreshEvents{c}.RecordHeldRefresh(t.Context(), dashboard.HeldRefresh{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", ResetsAt: resets, Limit: 5000, Remaining: 3,
	})

	require.Len(t, c.events, 1)
	e := c.events[0]
	assert.Equal(t, serverevent.TypeWebhook, e.Type)
	assert.Equal(t, serverevent.SeverityWarn, e.Severity)
	assert.Equal(t, "refresh", e.Subject)
	assert.Equal(t, "held", e.Code)
	assert.Equal(t, map[string]string{
		"forge": "github", "repo": "o/r", "resetsAt": "2030-01-02T03:04:05Z", "limit": "5000", "remaining": "3",
	}, e.Attrs)
}

func TestHeldRefreshEvents_AFailedReadHasNoBudget(t *testing.T) {
	t.Parallel()
	c := &captured{}

	heldRefreshEvents{c}.RecordHeldRefresh(t.Context(), dashboard.HeldRefresh{Forge: dashboard.ForgeGitHub, Repo: "o/r", Failed: true})

	require.Len(t, c.events, 1)
	assert.Equal(t, "failed", c.events[0].Code)
	assert.Equal(t, map[string]string{"forge": "github", "repo": "o/r"}, c.events[0].Attrs)
}
