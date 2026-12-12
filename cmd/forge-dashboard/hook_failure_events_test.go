package main

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func recordedHookFailure(t *testing.T, f dashboard.HookFailure) serverevent.Event {
	t.Helper()
	c := &captured{}

	hookFailureEvents{c}.RecordHookFailure(t.Context(), f)

	require.Len(t, c.events, 1)

	return c.events[0]
}

func TestHookFailureEvents(t *testing.T) {
	t.Parallel()

	t.Run("is a webhook warning about the hook", func(t *testing.T) {
		t.Parallel()
		e := recordedHookFailure(t, dashboard.HookFailure{
			Forge: dashboard.ForgeForgejo, Repo: "o/r", Operation: dashboard.HookCreate,
			Outcome: dashboard.HookUnavailable, ErrorKind: dashboard.ForgeErrorUpstream, UpstreamStatus: 502,
		})

		assert.Equal(t, serverevent.TypeWebhook, e.Type)
		assert.Equal(t, serverevent.SeverityWarn, e.Severity)
		assert.Equal(t, "hook", e.Subject)
		assert.Equal(t, "unavailable", e.Code)
		assert.Equal(t, 502, e.Status)
		assert.Equal(t, map[string]string{
			"forge": "forgejo", "repo": "o/r", "operation": "create", "errorKind": string(dashboard.ForgeErrorUpstream),
		}, e.Attrs)
	})

	t.Run("leaves out what it doesn't have", func(t *testing.T) {
		t.Parallel()
		e := recordedHookFailure(t, dashboard.HookFailure{Forge: dashboard.ForgeGitHub, Operation: dashboard.HookUpgrade, Outcome: dashboard.HookFailed})

		assert.NotContains(t, e.Attrs, "errorKind")
		assert.NotContains(t, e.Attrs, "repo")
	})
	t.Run("a storage failure names no forge", func(t *testing.T) {
		t.Parallel()
		e := recordedHookFailure(t, dashboard.HookFailure{Operation: dashboard.HookLoadCredentials, Outcome: dashboard.HookFailed})

		assert.Equal(t, map[string]string{"operation": "load_credentials"}, e.Attrs)
	})
}
