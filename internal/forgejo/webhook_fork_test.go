package forgejo_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// forkDelivery is Forgejo's fork payload: "forkee" is the repository that was
// forked and "repository" the new fork, the other way round from GitHub. The
// forked repository's count is read before the fork is added to it.
const forkDelivery = `{"forkee":{"name":"r","full_name":"o/r","html_url":"https://git.example/o/r","default_branch":"main","owner":{"login":"o"},"forks_count":2},` +
	`"repository":{"name":"r","full_name":"x/r","html_url":"https://git.example/x/r","default_branch":"trunk","owner":{"login":"x"},"forks_count":0},"sender":{}}`

func TestWebhookChange_Fork_CountsOneMoreForTheForkedRepository(t *testing.T) {
	t.Parallel()

	change, ok := forgejo.WebhookChange([]byte(forkDelivery))

	require.True(t, ok)
	assert.Equal(t, dashboard.RepoChange{
		Forge: dashboard.ForgeForgejo, Repo: "o/r", DefaultBranch: "main",
		Counts: &dashboard.RepoCounts{Forks: new(3)},
	}, change)
}

func TestReadDelivery_Fork_IsAboutTheForkedRepository(t *testing.T) {
	t.Parallel()

	h := http.Header{}
	h.Set("X-Forgejo-Event", "fork")
	h.Set("X-Forgejo-Event-Type", "fork")

	d := forgejo.ReadDelivery(h, []byte(forkDelivery))

	assert.Equal(t, "o/r", d.FullName)
}
