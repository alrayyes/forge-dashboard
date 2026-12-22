package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A published release states its tag and when it was published, in no forge's
// words. A draft, a pre-release, an edit or a deleted draft or pre-release states nothing a row of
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
		"deleted draft":         {"deleted", `"tag_name":"v2","draft":true,"published_at":null`, "", 0},
		"deleted pre-release":   {"deleted", `"tag_name":"v2","prerelease":true,"published_at":"` + when + `"`, "", 0},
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

// A deleted release that was published as a full one states its tag and when it
// was published, since a deletion carries no time of its own. A draft was never
// the latest release, and neither was a pre-release, so deleting one states
// nothing; a release that can't say when it was published can't be put in
// order against a publish of the same tag, so it states nothing either.
func TestReadDelivery_ADeletedReleaseStatesItsTagAndWhenItWasPublished(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}`
	for name, tc := range map[string]struct {
		action, release string
		kind            dashboard.FactKind
		tag             string
		at              int64
	}{
		"deleted":                     {"deleted", `"tag_name":"v2","draft":false,"prerelease":false,"published_at":"` + when + `"`, dashboard.FactReleaseRemoved, "v2", whenUnix},
		"deleted with no flags":       {"deleted", `"tag_name":"v2","published_at":"` + when + `"`, dashboard.FactReleaseRemoved, "v2", whenUnix},
		"deleted with no time":        {"deleted", `"tag_name":"v2","published_at":null`, dashboard.FactRelease, "", 0},
		"deleted with a time no read": {"deleted", `"tag_name":"v2","published_at":"yesterday"`, dashboard.FactRelease, "", 0},
		"deleted with no tag":         {"deleted", `"tag_name":"","published_at":"` + when + `"`, dashboard.FactRelease, "", 0},
		"edited":                      {"edited", `"tag_name":"v2","published_at":"` + when + `"`, dashboard.FactRelease, "", 0},
		"unpublished":                 {"unpublished", `"tag_name":"v2","published_at":"` + when + `"`, dashboard.FactRelease, "", 0},
		"deleted pre-release":         {"deleted", `"tag_name":"v2","prerelease":true,"published_at":"` + when + `"`, dashboard.FactRelease, "", 0},
		"deleted draft":               {"deleted", `"tag_name":"v2","draft":true,"published_at":"` + when + `"`, dashboard.FactRelease, "", 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := delivery("release", `{"action":"`+tc.action+`","release":{`+tc.release+`},`+repo+`}`)

			require.NotNil(t, d.Change)
			require.Len(t, d.Change.Facts, 1, "one delivery states one fact, so it adds one agreement")
			f := d.Change.Facts[0]
			assert.Equal(t, tc.kind, f.Kind)
			assert.Equal(t, tc.tag, f.Tag)
			assert.Equal(t, tc.at, f.At)
		})
	}
}

// A published release says where it can be read, which is what the row of the
// latest release shows beside its tag. Nothing else a release delivery states
// carries it, since nothing else is shown.
func TestReadDelivery_AReleaseStatesWhereItCanBeRead(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}`
	const url = "https://github.com/o/r/releases/tag/v2"
	for name, tc := range map[string]struct {
		action, release, want string
	}{
		"published":   {"published", `"tag_name":"v2","html_url":"` + url + `","published_at":"` + when + `"`, url},
		"pre-release": {"published", `"tag_name":"v2","prerelease":true,"html_url":"` + url + `","published_at":"` + when + `"`, ""},
		"edited":      {"edited", `"tag_name":"v2","html_url":"` + url + `","published_at":"` + when + `"`, ""},
		"deleted":     {"deleted", `"tag_name":"v2","html_url":"` + url + `","published_at":"` + when + `"`, ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := delivery("release", `{"action":"`+tc.action+`","release":{`+tc.release+`},`+repo+`}`)

			require.NotNil(t, d.Change)
			require.Len(t, d.Change.Facts, 1)
			assert.Equal(t, tc.want, d.Change.Facts[0].URL)
		})
	}
}
