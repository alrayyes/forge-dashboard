package push_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestService_AnOwnPullRequestNoticeNamesItAndOpensIt(t *testing.T) {
	t.Parallel()
	for kind, want := range map[push.OwnPullRequestKind]string{
		push.OwnChangesRequested: "octo-demo/widgets: changes were requested on your pull request",
		push.OwnChecksFailed:     "octo-demo/widgets: checks failed on your pull request",
		push.OwnConflict:         "octo-demo/widgets: your pull request has a merge conflict",
		push.OwnDequeued:         "octo-demo/widgets: your pull request dropped out of the merge queue",
	} {
		svc, sender := alertService(t)

		svc.OwnPullRequest(t.Context(), dashboard.ForgeGitHub, "octo-demo/widgets", 7, kind)

		require.Equal(t, 1, sender.count())
		got := sender.sent[0].payload
		assert.Equal(t, want, got.Title)
		assert.Equal(t, "Pull request #7", got.Body)
		assert.Equal(t, string(kind)+":github:octo-demo/widgets#7", got.Tag)
		assert.Equal(t, "/pull-requests.html?pr=github/octo-demo/widgets/7", got.URL)
	}
}

func TestService_AnOwnPullRequestKindTurnedOffSendsNothing(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	p := push.DefaultPreferences()
	p.OwnChangesRequested, p.OwnChecksFailed, p.OwnConflict, p.OwnDequeued = false, false, false, false
	require.NoError(t, svc.SetPreferences(t.Context(), p))

	for _, kind := range []push.OwnPullRequestKind{push.OwnChangesRequested, push.OwnChecksFailed, push.OwnConflict, push.OwnDequeued} {
		svc.OwnPullRequest(t.Context(), dashboard.ForgeGitHub, "octo-demo/widgets", 7, kind)
	}

	assert.Zero(t, sender.count())
}

func TestDefaultPreferences_OwnPullRequestKindsAreOn(t *testing.T) {
	t.Parallel()
	p := push.DefaultPreferences()

	assert.True(t, p.OwnChangesRequested)
	assert.True(t, p.OwnChecksFailed)
	assert.True(t, p.OwnConflict)
	assert.True(t, p.OwnDequeued)
}
