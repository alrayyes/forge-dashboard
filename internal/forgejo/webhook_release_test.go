package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWebhookChange_Releases(t *testing.T) {
	t.Parallel()

	const published = `"id":7,"tag_name":"v2","name":"Two","html_url":"https://x/2","body":"Notes","published_at":"2026-12-01T10:00:00Z"`
	want := dashboard.ReleaseDelivery{
		ID: 7, Tag: "v2", Name: "Two", URL: "https://x/2", Notes: "Notes", PublishedAt: "2026-12-01T10:00:00Z",
	}
	removed, prerelease := want, want
	removed.Removed, removed.Gone = true, true
	prerelease.Prerelease = true

	for name, tc := range map[string]struct {
		action, release string
		want            dashboard.ReleaseDelivery
	}{
		"published":   {"published", published, want},
		"edited":      {"updated", published, want},
		"pre-release": {"published", published + `,"prerelease":true`, prerelease},
		"deleted":     {"deleted", published, removed},
		"draft":       {"updated", published + `,"draft":true`, removed},
	} {
		got, ok := forgejo.WebhookChange([]byte(`{"action":"` + tc.action + `","release":{` + tc.release +
			`},"repository":{"full_name":"o/r","default_branch":"main"}}`))

		require.True(t, ok, name)
		require.NotNil(t, got.Release, name)
		assert.Equal(t, tc.want, *got.Release, name)
	}
}

func TestWebhookChange_AReleaseCarriesItsAuthor(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		author string
		want   *dashboard.Person
	}{
		"named":    {`{"login":"demo-a","avatar_url":"https://x/a.png"}`, &dashboard.Person{Login: "demo-a", AvatarURL: "https://x/a.png"}},
		"username": {`{"username":"demo-b"}`, &dashboard.Person{Login: "demo-b"}},
		"none":     {`null`, nil},
	} {
		got, ok := forgejo.WebhookChange([]byte(`{"action":"published","release":{"tag_name":"v2","published_at":"2026-12-01T10:00:00Z","author":` +
			tc.author + `},"repository":{"full_name":"o/r","default_branch":"main"}}`))

		require.True(t, ok, name)
		require.NotNil(t, got.Release, name)
		assert.Equal(t, tc.want, got.Release.Author, name)
	}
}
