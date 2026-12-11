package main

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type captured struct{ events []serverevent.Event }

func (c *captured) Record(_ context.Context, e serverevent.Event) error {
	c.events = append(c.events, e)

	return nil
}

func recordedFailure(t *testing.T, f dashboard.RefreshFailure) serverevent.Event {
	t.Helper()
	c := &captured{}

	refreshFailureEvents{c}.RecordRefreshFailure(t.Context(), f)

	require.Len(t, c.events, 1)

	return c.events[0]
}

func TestRefreshFailureEvents_AForgeFailureIsAForgeCallEventAboutTheRefresh(t *testing.T) {
	t.Parallel()

	e := recordedFailure(t, dashboard.RefreshFailure{Forge: dashboard.ForgeGitHub})

	assert.Equal(t, serverevent.TypeForgeCall, e.Type)
	assert.Equal(t, "refresh", e.Subject)
	assert.Equal(t, serverevent.SeverityWarn, e.Severity)
}

func TestRefreshFailureEvents_TheFactsBecomeAttributes(t *testing.T) {
	t.Parallel()
	last := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)

	e := recordedFailure(t, dashboard.RefreshFailure{
		Forge: dashboard.ForgeGitHub, ErrorKind: dashboard.ForgeErrorUpstream, Error: "boom", UpstreamStatus: 502,
		Path: dashboard.FetchPathError, Request: dashboard.FailedRequestRefresh, Fault: dashboard.Fault("timeout"), Consecutive: 3, LastReadAt: &last,
	})

	assert.Equal(t, map[string]string{
		"forge": "github", "errorKind": "upstream_error", "error": "boom", "upstreamStatus": "502", "path": "error",
		"request": "refresh", "fault": "timeout", "consecutive": "3", "lastReadAt": "2026-12-11T10:00:00Z",
	}, e.Attrs)
}

func TestRefreshFailureEvents_AnInstallationFailureNamesTheInstallation(t *testing.T) {
	t.Parallel()

	e := recordedFailure(t, dashboard.RefreshFailure{Forge: dashboard.ForgeGitHub, Installation: 42})

	assert.Equal(t, "42", e.Attrs["installation"])
}

func TestRefreshFailureEvents_TheStatusAndCodeAreThoseOfTheFailure(t *testing.T) {
	t.Parallel()

	e := recordedFailure(t, dashboard.RefreshFailure{Forge: dashboard.ForgeGitHub, ErrorKind: dashboard.ForgeErrorUpstream, UpstreamStatus: 502})

	assert.Equal(t, 502, e.Status)
	assert.Equal(t, "upstream_error", e.Code)
}
