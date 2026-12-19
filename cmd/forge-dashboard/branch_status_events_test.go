package main

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestBranchStatusEvents_AChangeNamesTheStatusesAndTheSource(t *testing.T) {
	t.Parallel()
	c := &captured{}
	at := time.Date(2030, 1, 2, 3, 4, 5, 0, time.UTC)

	branchStatusEvents{c}.RecordBranchStatusChange(t.Context(), dashboard.BranchStatusChange{
		At: at, Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: "main",
		From: dashboard.MainBranchRunning, To: dashboard.MainBranchFailed, Source: dashboard.BranchSourceWebhook,
	})

	require.Len(t, c.events, 1)
	e := c.events[0]
	assert.Equal(t, serverevent.TypeSystem, e.Type)
	assert.Equal(t, serverevent.SeverityInfo, e.Severity)
	assert.Equal(t, "branch_status", e.Subject)
	assert.Equal(t, "changed", e.Code)
	assert.Equal(t, at, e.At)
	assert.Equal(t, map[string]string{
		"forge": "github", "repo": "o/r", "branch": "main", "from": "running", "to": "failed", "source": "webhook",
	}, e.Attrs)
}

func TestBranchStatusEvents_ADiscardNamesBothTimes(t *testing.T) {
	t.Parallel()
	c := &captured{}
	at := time.Date(2030, 1, 2, 3, 4, 5, 0, time.UTC)
	kept := at.Add(-2 * time.Second)

	branchStatusEvents{c}.RecordBranchStatusDiscard(t.Context(), dashboard.BranchStatusDiscard{
		At: at, Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: "main",
		Source: dashboard.BranchSourcePoll, KeptSource: dashboard.BranchSourceWebhook, KeptAt: kept,
	})

	require.Len(t, c.events, 1)
	e := c.events[0]
	assert.Equal(t, serverevent.TypeSystem, e.Type)
	assert.Equal(t, "branch_status", e.Subject)
	assert.Equal(t, "discarded", e.Code)
	assert.Equal(t, map[string]string{
		"forge": "github", "repo": "o/r", "branch": "main", "source": "poll", "keptSource": "webhook",
		"observedAt": "2030-01-02T03:04:05Z", "keptAt": "2030-01-02T03:04:03Z",
	}, e.Attrs)
}
