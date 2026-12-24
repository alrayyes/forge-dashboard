package pulldelivery_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const mergedDelivery = `{"action":"closed","number":7,"pull_request":{"number":7,"title":"A change","merged":true,
"html_url":"https://x/o/a/pull/7","user":{"login":"u","avatar_url":"https://x/a.png"},
"labels":[{"name":"bug","color":"d73a4a"}],"created_at":"2026-12-01T10:00:00Z",
"closed_at":"2026-12-10T10:00:00Z","merged_at":"2026-12-10T10:00:00Z"},
"repository":{"full_name":"o/a"}}`

func TestWebhookChange_AClosedPullRequestIsCarried(t *testing.T) {
	t.Parallel()

	merged := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	for forge, read := range map[dashboard.Forge]func([]byte) (dashboard.RepoChange, bool){
		dashboard.ForgeGitHub: github.WebhookChange, dashboard.ForgeForgejo: forgejo.WebhookChange,
	} {
		c, ok := read([]byte(mergedDelivery))

		require.True(t, ok, forge)
		assert.Equal(t, &dashboard.ClosedPullRequest{
			Forge: forge, Repo: "o/a", Number: 7, Title: "A change", URL: "https://x/o/a/pull/7",
			Author: "u", AuthorAvatarURL: "https://x/a.png",
			Labels:    []dashboard.Label{{Name: "bug", Color: "d73a4a"}},
			CreatedAt: time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC),
			ClosedAt:  merged, MergedAt: &merged,
		}, c.ClosedPullRequest, forge)
	}
}

func TestWebhookChange_ADeliveryThatSaysTooLittleCarriesNothing(t *testing.T) {
	t.Parallel()

	c, ok := github.WebhookChange([]byte(`{"action":"closed","pull_request":{"number":7,"merged":false},"repository":{"full_name":"o/a"}}`))

	require.True(t, ok)
	assert.Nil(t, c.ClosedPullRequest)
}
