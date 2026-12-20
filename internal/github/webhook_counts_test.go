package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWebhookChange_StarsAndForks(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r","stargazers_count":5,"forks_count":0}`
	for name, body := range map[string]string{
		"a star":         `{"action":"created","starred_at":"2026-09-14T16:00:00Z",` + repo + `,"sender":{}}`,
		"a star removed": `{"action":"deleted","starred_at":null,` + repo + `,"sender":{}}`,
		"a fork":         `{"forkee":{"full_name":"x/r"},` + repo + `,"sender":{}}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			change, ok := github.WebhookChange([]byte(body))

			require.True(t, ok)
			assert.Equal(t, dashboard.RepoChange{
				Forge: dashboard.ForgeGitHub, Repo: "o/r",
				Counts: &dashboard.RepoCounts{Stars: new(5), Forks: new(0)},
			}, change)
		})
	}
}
