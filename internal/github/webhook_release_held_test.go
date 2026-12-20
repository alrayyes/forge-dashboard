package github_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A release delivery carries the release the dialog shows, so it can open with
// no forge read. One that leaves no published release behind says it is gone.
func TestReadDelivery_AReleaseCarriesWhatTheDialogShows(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}`
	const full = `"tag_name":"v2","name":"Spring","html_url":"https://github.com/o/r/releases/tag/v2","body":"## Notes","published_at":"` + when + `"`
	for name, tc := range map[string]struct {
		action, release string
		gone            bool
	}{
		"published":   {"published", full, false},
		"released":    {"released", full, false},
		"edited":      {"edited", full, false},
		"created":     {"created", full, false},
		"deleted":     {"deleted", full, true},
		"unpublished": {"unpublished", full, true},
		"pre-release": {"prereleased", full + `,"prerelease":true`, false},
		"draft":       {"edited", full + `,"draft":true`, true},
		"no time":     {"edited", `"tag_name":"v2","name":"Spring","published_at":null`, true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := delivery("release", `{"action":"`+tc.action+`","release":{`+tc.release+`},`+repo+`}`)

			require.NotNil(t, d.Change)
			require.NotNil(t, d.Change.Release)
			assert.Equal(t, "v2", d.Change.Release.Tag)
			assert.Equal(t, tc.gone, d.Change.Release.Gone)
			assert.Equal(t, name == "pre-release", d.Change.Release.Prerelease)
			if !tc.gone {
				assert.Equal(t, "Spring", d.Change.Release.Name)
				assert.Equal(t, "https://github.com/o/r/releases/tag/v2", d.Change.Release.URL)
				assert.Equal(t, "## Notes", d.Change.Release.Notes)
				assert.Equal(t, when, d.Change.Release.PublishedAt)
			}
		})
	}
}

func TestReadDelivery_AReleaseWithNoTagCarriesNothing(t *testing.T) {
	t.Parallel()

	d := delivery("release", `{"action":"edited","release":{"tag_name":""},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}}`)

	require.NotNil(t, d.Change)
	assert.Nil(t, d.Change.Release)
}
