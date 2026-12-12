package github_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWebhookGap_NotedWhenTheHookIsSeenSwitchedOff(t *testing.T) {
	t.Parallel()

	before := time.Now()
	srv := hookEventsServerWith(t, []string{"*"}, false)
	client := github.NewClient("test-token", "", srv.URL)
	client.SetWebhookPath("/api/webhooks/github/tok123")
	client.Fetch(t.Context())

	assert.False(t, client.WebhookGap("alrayyes/a").Before(before))
}

// Our own repair of a hook no probe had read is also a sign it was broken.
func TestWebhookGap_NotedWhenTheHookIsRepaired(t *testing.T) {
	t.Parallel()

	before := time.Now()
	hooks := newFakeHooks(t, false, allHookEvents)
	client := github.NewClient("test-token", "", hooks.srv.URL)
	updated, err := client.UpgradeWebhook(t.Context(), "alrayyes", "a", repairTarget, "secret")
	require.NoError(t, err)
	require.True(t, updated)

	assert.False(t, client.WebhookGap("alrayyes/a").Before(before))
}

func TestWebhookGap_NoneForAWorkingHook(t *testing.T) {
	t.Parallel()

	srv := hookEventsServer(t, []string{"*"})
	client := github.NewClient("test-token", "", srv.URL)
	client.SetWebhookPath("/api/webhooks/github/tok123")
	client.Fetch(t.Context())

	assert.True(t, client.WebhookGap("alrayyes/a").IsZero())
}
