package github_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const packageRepo = `"repository":{"full_name":"demo-lab/portal","default_branch":"main"}`

func npmPackage(action string) string {
	return `{"action":"` + action + `","package":{"name":"portal","package_type":"NPM","html_url":"https://github.com/demo-lab/portal/packages/1",` +
		`"package_version":{"version":"18.3.0","html_url":"https://github.com/demo-lab/portal/packages/1?version=18.3.0","created_at":"2026-12-21T09:00:00Z"}},` + packageRepo + `}`
}

func TestWebhookChange_APackagePublished_NamesItsTypeNameVersionAndPage(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, npmPackage("published"))

	require.NotNil(t, got.Package)
	assert.Equal(t, dashboard.ForgeGitHub, got.Package.Forge)
	assert.Equal(t, "demo-lab/portal", got.Package.Repo)
	assert.Equal(t, "npm", got.Package.Type)
	assert.Equal(t, "portal", got.Package.Name)
	assert.Equal(t, "18.3.0", got.Package.Version)
	assert.Equal(t, "https://github.com/demo-lab/portal/packages/1?version=18.3.0", got.Package.URL)
	assert.True(t, time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC).Equal(got.Package.At))
}

func TestWebhookChange_APackagePublished_TellsWatchersWithAFactAndNothingToFetch(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, npmPackage("published"))

	assert.Equal(t, []dashboard.FactKind{dashboard.FactPackage}, factKinds(got))
}

func TestWebhookChange_APackageUpdated_IsKeptToo(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, npmPackage("updated"))

	assert.NotNil(t, got.Package)
}

func TestWebhookChange_AContainerImage_NamesTheTagNotTheDigest(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"published","package":{"name":"portal","package_type":"CONTAINER","html_url":"https://github.com/orgs/demo-lab/packages/container/package/portal",`+
		`"package_version":{"version":"sha256:abc","container_metadata":{"tag":{"name":"v18.3.0"}}}},`+packageRepo+`}`)

	require.NotNil(t, got.Package)
	assert.Equal(t, "container", got.Package.Type)
	assert.Equal(t, "v18.3.0", got.Package.Version)
	assert.Equal(t, "https://github.com/orgs/demo-lab/packages/container/package/portal", got.Package.URL)
}

func TestWebhookChange_ADockerPackage_IsTheContainerType(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"published","package":{"name":"portal","package_type":"DOCKER","html_url":"https://github.com/x","package_version":{"version":"sha256:abc","container_metadata":{"tag":{"name":"v1"}}}},`+packageRepo+`}`)

	require.NotNil(t, got.Package)
	assert.Equal(t, "container", got.Package.Type)
}

func TestWebhookChange_AnIgnoredPackageAction_KeepsNothing(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"created", "edited"} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()

			got := accessChangeOf(t, npmPackage(action))

			assert.Nil(t, got.Package)
		})
	}
}

func TestWebhookChange_APackageDeleted_NamesTheVersionToDrop(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, npmPackage("deleted"))

	require.NotNil(t, got.Package)
	assert.True(t, got.PackageGone)
	assert.Equal(t, "npm", got.Package.Type)
	assert.Equal(t, "portal", got.Package.Name)
	assert.Equal(t, "18.3.0", got.Package.Version)
	assert.Equal(t, "demo-lab/portal", got.Package.Repo)
}

func TestWebhookChange_APackageDeleted_TellsWatchersWithAFact(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, npmPackage("deleted"))

	assert.Equal(t, []dashboard.FactKind{dashboard.FactPackage}, factKinds(got))
}

func TestWebhookChange_APackagePublished_IsNotMarkedGone(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, npmPackage("published"))

	assert.False(t, got.PackageGone)
}

func TestWebhookChange_ADeletedContainerTag_NamesTheTag(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"deleted","package":{"name":"portal","package_type":"CONTAINER","html_url":"https://github.com/x",`+
		`"package_version":{"version":"sha256:abc","container_metadata":{"tag":{"name":"v18.3.0"}}}},`+packageRepo+`}`)

	require.NotNil(t, got.Package)
	assert.True(t, got.PackageGone)
	assert.Equal(t, "v18.3.0", got.Package.Version)
}

func TestWebhookChange_AnIgnoredPackageAction_IsStillAPackageDelivery(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, npmPackage("edited"))

	assert.Empty(t, factKinds(got))
}

func TestWebhookChange_AnUntaggedContainerImage_StatesNoVersion(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"published","package":{"name":"portal","package_type":"CONTAINER","html_url":"https://github.com/x"},"package_version":null,`+packageRepo+`}`)

	assert.Nil(t, got.Package)
}

func TestWebhookChange_APackageWithANonWebAddress_KeepsNoLink(t *testing.T) {
	t.Parallel()

	got := accessChangeOf(t, `{"action":"published","package":{"name":"portal","package_type":"NPM","html_url":"javascript:alert(1)","package_version":{"version":"1.0.0"}},`+packageRepo+`}`)

	require.NotNil(t, got.Package)
	assert.Empty(t, got.Package.URL)
}
