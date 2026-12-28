package forgejo_test

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func releaseByTag(t *testing.T, release map[string]any) (dashboard.ReleaseDetails, error) {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/releases/tags/v1.0.0", func(w http.ResponseWriter, _ *http.Request) {
		if release == nil {
			w.WriteHeader(http.StatusNotFound)

			return
		}
		writeJSON(t, w, release)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token").GetReleaseDetails(t.Context(), "alrayyes", "a", "v1.0.0") //nolint:wrapcheck // the test reads the client's own error
}

func publishedReleaseBody(extra map[string]any) map[string]any {
	release := map[string]any{
		"id": 1, "tag_name": "v1.0.0", "name": "First", "html_url": "https://x/1",
		"body": "## Notes\n- The first one", "published_at": "2026-12-01T12:00:00+02:00",
	}
	maps.Copy(release, extra)

	return release
}

func TestGetReleaseDetails_ReturnsTheTitleAndNotes(t *testing.T) {
	t.Parallel()

	details, err := releaseByTag(t, publishedReleaseBody(nil))

	require.NoError(t, err)
	assert.Equal(t, dashboard.ReleaseDetails{
		Tag: "v1.0.0", Name: "First", URL: "https://x/1", PublishedAt: "2026-12-01T10:00:00Z",
		Notes: dashboard.DetailsBody{
			Text: "## Notes\n- The first one", Format: dashboard.FormatMarkdown,
			// Empty lists, not null: the dialog's contract requires them.
			Reactions: dashboard.Reactions{
				ThumbsUp:   dashboard.Reaction{Logins: []string{}},
				ThumbsDown: dashboard.Reaction{Logins: []string{}},
			},
		},
	}, details)
}

func TestGetReleaseDetails_CarriesThePublisherAsTheAuthor(t *testing.T) {
	t.Parallel()

	details, err := releaseByTag(t, publishedReleaseBody(map[string]any{
		"author": map[string]any{"login": "demo-a", "avatar_url": "https://x/avatars/1"},
	}))

	require.NoError(t, err)
	assert.Equal(t, &dashboard.Person{Login: "demo-a", AvatarURL: "https://x/avatars/1"}, details.Author)
}

func TestGetReleaseDetails_CapsLongNotes(t *testing.T) {
	t.Parallel()

	details, err := releaseByTag(t, publishedReleaseBody(map[string]any{
		"body": strings.Repeat("n", dashboard.MaxDetailsBodyRunes+1),
	}))

	require.NoError(t, err)
	assert.True(t, details.Notes.Truncated)
}

func TestGetReleaseDetails_APreReleaseIsReadAndMarked(t *testing.T) {
	t.Parallel()

	details, err := releaseByTag(t, publishedReleaseBody(map[string]any{"prerelease": true}))

	require.NoError(t, err)
	assert.True(t, details.Prerelease)
	assert.Equal(t, "First", details.Name)
}

func TestGetReleaseDetails_AFullReleaseIsNotMarkedAPreRelease(t *testing.T) {
	t.Parallel()

	details, err := releaseByTag(t, publishedReleaseBody(nil))

	require.NoError(t, err)
	assert.False(t, details.Prerelease)
}

func TestGetReleaseDetails_AnythingButAPublishedReleaseIsNotFound(t *testing.T) {
	t.Parallel()

	for name, release := range map[string]map[string]any{
		"missing":     nil,
		"draft":       publishedReleaseBody(map[string]any{"draft": true}),
		"unpublished": publishedReleaseBody(map[string]any{"published_at": nil}),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			_, err := releaseByTag(t, release)

			var clientErr *dashboard.ClientError
			require.ErrorAs(t, err, &clientErr)
			assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
		})
	}
}
