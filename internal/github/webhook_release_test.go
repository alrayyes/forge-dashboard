package github_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A published release states its tag and when it was published, in no forge's
// words. A draft, a pre-release, an edit or a deletion states nothing a row of
// the latest release holds.
func TestReadDelivery_AReleaseStatesItsTagAndWhen(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}`
	for name, tc := range map[string]struct {
		action, release string
		tag             string
		at              int64
	}{
		"published":             {"published", `"tag_name":"v2","draft":false,"published_at":"` + when + `"`, "v2", whenUnix},
		"released":              {"released", `"tag_name":"v2","draft":false,"published_at":"` + when + `"`, "v2", whenUnix},
		"pre-release":           {"prereleased", `"tag_name":"v2","prerelease":true,"published_at":"` + when + `"`, "", 0},
		"published pre-release": {"published", `"tag_name":"v2","prerelease":true,"published_at":"` + when + `"`, "", 0},
		"published draft":       {"published", `"tag_name":"v2","draft":true,"published_at":"` + when + `"`, "", 0},
		"released draft":        {"released", `"tag_name":"v2","draft":true,"prerelease":true,"published_at":"` + when + `"`, "", 0},
		"draft":                 {"created", `"tag_name":"v2","draft":true,"published_at":null`, "", 0},
		"edited":                {"edited", `"tag_name":"v2","published_at":"` + when + `"`, "", 0},
		"deleted":               {"deleted", `"tag_name":"v2","published_at":"` + when + `"`, "", 0},
		"time that can't read":  {"published", `"tag_name":"v2","published_at":"yesterday"`, "v2", 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := delivery("release", `{"action":"`+tc.action+`","release":{`+tc.release+`},`+repo+`}`)

			require.NotNil(t, d.Change)
			require.Len(t, d.Change.Facts, 1)
			assert.Equal(t, tc.tag, d.Change.Facts[0].Tag)
			assert.Equal(t, tc.at, d.Change.Facts[0].At)
		})
	}
}
