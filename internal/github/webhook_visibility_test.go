package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A repository made public or private states who can see it, and the time the
// repository was updated, in no forge's words. The action names the direction,
// and a body that says otherwise states nothing.
func TestReadDelivery_APublicizedOrPrivatizedRepositoryStatesItsVisibility(t *testing.T) {
	t.Parallel()

	repo := func(extra string) string {
		return `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main","updated_at":"` + when + `"` + extra + `}`
	}
	for name, tc := range map[string]struct {
		action, repo string
		want         dashboard.Visibility
		at           int64
	}{
		"publicized":                     {"publicized", repo(`,"visibility":"public"`), dashboard.VisibilityPublic, whenUnix},
		"publicized, visibility unsaid":  {"publicized", repo(``), dashboard.VisibilityPublic, whenUnix},
		"privatized":                     {"privatized", repo(`,"visibility":"private"`), dashboard.VisibilityPrivate, whenUnix},
		"privatized, visibility unsaid":  {"privatized", repo(``), dashboard.VisibilityPrivate, whenUnix},
		"privatized to internal":         {"privatized", repo(`,"visibility":"internal"`), dashboard.VisibilityInternal, whenUnix},
		"publicized, body says private":  {"publicized", repo(`,"visibility":"private"`), "", whenUnix},
		"privatized, body says public":   {"privatized", repo(`,"visibility":"public"`), "", whenUnix},
		"privatized, a word not known":   {"privatized", repo(`,"visibility":"secret"`), "", whenUnix},
		"time that can't be read":        {"publicized", `"repository":{"full_name":"o/r","updated_at":"soon"}`, dashboard.VisibilityPublic, 0},
		"publicized, mixed case in body": {"publicized", repo(`,"visibility":"PUBLIC"`), dashboard.VisibilityPublic, whenUnix},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := delivery("repository", `{"action":"`+tc.action+`","sender":{},`+tc.repo+`}`)

			require.NotNil(t, d.Change)
			assert.False(t, d.Change.Relisted)
			require.Len(t, d.Change.Facts, 1)
			f := d.Change.Facts[0]
			assert.Equal(t, dashboard.FactVisibility, f.Kind)
			assert.Equal(t, dashboard.ForgeGitHub, f.Forge)
			assert.Equal(t, "o/r", f.Repo)
			assert.Equal(t, tc.want, f.Visibility)
			assert.Equal(t, tc.at, f.At)
		})
	}
}

// Another subject sharing the action's name is not a repository delivery.
func TestWebhookChange_APublicizedActionOfAnotherSubjectStatesNothing(t *testing.T) {
	t.Parallel()

	_, ok := github.WebhookChange([]byte(`{"action":"publicized","label":{},"repository":{"full_name":"o/r"}}`))

	assert.False(t, ok)
}
