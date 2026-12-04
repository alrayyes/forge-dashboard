package api

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWithAutoMergeIntent_HeldBy(t *testing.T) {
	t.Parallel()

	on := true
	intents := map[string]struct{}{settings.AutoMergeKey("forgejo", "o/r", 7): {}}
	forgejoPR := func(n int, scheduled bool) dashboard.PullRequest {
		pr := dashboard.PullRequest{Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: n}
		if scheduled {
			pr.AutoMergeEnabled = &on
			pr.AutoMergeHeldBy = dashboard.AutoMergeHeldByForge
		}

		return pr
	}

	both := withAutoMergeIntent(forgejoPR(7, true), intents)
	require.NotNil(t, both.AutoMergeEnabled)
	assert.Equal(t, dashboard.AutoMergeHeldByDashboard, both.AutoMergeHeldBy, "the app's loop merges, so it wins")

	appOnly := withAutoMergeIntent(forgejoPR(7, false), intents)
	assert.Equal(t, dashboard.AutoMergeHeldByDashboard, appOnly.AutoMergeHeldBy)

	forgeOnly := withAutoMergeIntent(forgejoPR(8, true), intents)
	assert.Equal(t, dashboard.AutoMergeHeldByForge, forgeOnly.AutoMergeHeldBy)

	neither := withAutoMergeIntent(forgejoPR(8, false), intents)
	assert.Empty(t, neither.AutoMergeHeldBy)

	gh := withAutoMergeIntent(dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 7, AutoMergeHeldBy: dashboard.AutoMergeHeldByForge}, intents)
	assert.Equal(t, dashboard.AutoMergeHeldByForge, gh.AutoMergeHeldBy, "GitHub is always the forge")
}

func TestWithAutoMergeIntent_Manager(t *testing.T) {
	t.Parallel()

	none := map[string]struct{}{}

	gh := withAutoMergeIntent(dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}, none)
	assert.Equal(t, dashboard.AutoMergeHeldByForge, gh.AutoMergeManager, "the forge manages GitHub's, armed or not")

	fj := withAutoMergeIntent(dashboard.PullRequest{Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: 1}, none)
	assert.Equal(t, dashboard.AutoMergeHeldByDashboard, fj.AutoMergeManager, "this app manages Forgejo's, armed or not")

	unknown := withAutoMergeIntent(dashboard.PullRequest{Forge: "nope", Repo: "o/r", Number: 1}, none)
	assert.Empty(t, unknown.AutoMergeManager, "a forge this build doesn't know is unknown, never a guess")
}

func TestAutoMergeAdapterForManager(t *testing.T) {
	t.Parallel()

	app, ok := autoMergeAdapterForManager(dashboard.AutoMergeManagerApp)
	assert.True(t, ok)
	assert.IsType(t, appHeldAutoMerge{}, app)

	forge, ok := autoMergeAdapterForManager(dashboard.AutoMergeManagerForge)
	assert.True(t, ok)
	assert.IsType(t, forgeHeldAutoMerge{}, forge)

	for _, manager := range []string{dashboard.AutoMergeManagerUnknown, "", "somebody-new"} {
		adapter, ok := autoMergeAdapterForManager(manager)
		assert.False(t, ok, "%q is refused, never folded into the forge's", manager)
		assert.Nil(t, adapter, manager)
	}
}

func TestAutoMergeAdapterFor_KnownForgesFollowTheirManager(t *testing.T) {
	t.Parallel()

	gh, ok := autoMergeAdapterFor(string(dashboard.ForgeGitHub))
	assert.True(t, ok)
	assert.IsType(t, forgeHeldAutoMerge{}, gh)

	fj, ok := autoMergeAdapterFor(string(dashboard.ForgeForgejo))
	assert.True(t, ok)
	assert.IsType(t, appHeldAutoMerge{}, fj)

	_, ok = autoMergeAdapterFor("gitea")
	assert.False(t, ok)
}
