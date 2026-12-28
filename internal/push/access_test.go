package push_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestService_AnAccessNoticeNamesTheRepositoryAndWhatHappened(t *testing.T) {
	t.Parallel()
	for kind, title := range map[dashboard.AccessChangeKind]string{
		dashboard.AccessDeployKey:    "octo-demo/widgets: a deploy key was added",
		dashboard.AccessCollaborator: "octo-demo/widgets: a collaborator was added",
		dashboard.AccessPublic:       "octo-demo/widgets: it was made public",
	} {
		svc, sender := alertService(t)

		svc.AccessChanged(t.Context(), dashboard.AccessChange{
			ID: "github/octo-demo/widgets/" + string(kind) + "/7", Forge: dashboard.ForgeGitHub,
			Repo: "octo-demo/widgets", Kind: kind, Subject: "demo-build-server",
		})

		require.Equal(t, 1, sender.count())
		got := sender.sent[0].payload
		assert.Equal(t, title, got.Title)
		assert.NotContains(t, got.Title+got.Body, "demo-build-server", "never a title or a name")
		assert.Equal(t, "access:github/octo-demo/widgets/"+string(kind)+"/7", got.Tag)
		assert.Equal(t, "/needs-you.html?access=github%2Focto-demo%2Fwidgets%2F"+string(kind)+"%2F7", got.URL)
	}
}

func TestService_AccessChangesTurnedOffSendNothing(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	p := push.DefaultPreferences()
	assert.True(t, p.AccessChanged, "on by default")
	p.AccessChanged = false
	require.NoError(t, svc.SetPreferences(t.Context(), p))

	svc.AccessChanged(t.Context(), dashboard.AccessChange{Repo: "octo-demo/widgets", Kind: dashboard.AccessPublic})

	assert.Zero(t, sender.count())
}
