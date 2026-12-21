package forgejo_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo's package delivery names its repository inside the package, and a
// package that no repository holds names none (modules/structs/hook.go and
// modules/structs/package.go).
const packageRepository = `"repository":{"name":"portal","full_name":"demo-lab/portal","default_branch":"main","owner":{"login":"demo-lab"}}`

func npmPackage(action string) string {
	return `{"action":"` + action + `","package":{"type":"npm","name":"portal","version":"18.3.0",` +
		`"html_url":"https://forge.example/demo-lab/-/packages/npm/portal/18.3.0","created_at":"2026-12-21T09:00:00Z",` +
		packageRepository + `},"sender":{"login":"someone"}}`
}

func packageChange(t *testing.T, body string) dashboard.RepoChange {
	t.Helper()
	got, ok := forgejo.WebhookChange([]byte(body))
	require.True(t, ok)

	return got
}

func factKinds(c dashboard.RepoChange) []dashboard.FactKind {
	kinds := []dashboard.FactKind{}
	for _, f := range c.Facts {
		kinds = append(kinds, f.Kind)
	}

	return kinds
}

func TestWebhookChange_APackageCreated_NamesItsTypeNameVersionAndPage(t *testing.T) {
	t.Parallel()

	got := packageChange(t, npmPackage("created"))

	assert.Equal(t, dashboard.ForgeForgejo, got.Forge)
	assert.Equal(t, "demo-lab/portal", got.Repo)
	require.NotNil(t, got.Package)
	assert.False(t, got.PackageGone)
	assert.Equal(t, dashboard.ForgeForgejo, got.Package.Forge)
	assert.Equal(t, "demo-lab/portal", got.Package.Repo)
	assert.Equal(t, "npm", got.Package.Type)
	assert.Equal(t, "portal", got.Package.Name)
	assert.Equal(t, "18.3.0", got.Package.Version)
	assert.Equal(t, "https://forge.example/demo-lab/-/packages/npm/portal/18.3.0", got.Package.URL)
	assert.True(t, time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC).Equal(got.Package.At))
}

func TestWebhookChange_APackageCreated_TellsWatchersWithAFactAndNothingToFetch(t *testing.T) {
	t.Parallel()

	got := packageChange(t, npmPackage("created"))

	assert.Equal(t, []dashboard.FactKind{dashboard.FactPackage}, factKinds(got))
}

func TestWebhookChange_APackageDeleted_NamesTheVersionToDrop(t *testing.T) {
	t.Parallel()

	got := packageChange(t, npmPackage("deleted"))

	require.NotNil(t, got.Package)
	assert.True(t, got.PackageGone)
	assert.Equal(t, "18.3.0", got.Package.Version)
	assert.Equal(t, []dashboard.FactKind{dashboard.FactPackage}, factKinds(got))
}

func TestWebhookChange_APackageWithNoWebAddress_KeepsNoLink(t *testing.T) {
	t.Parallel()

	for name, link := range map[string]string{
		"missing":    ``,
		"script":     `"html_url":"javascript:alert(1)",`,
		"relative":   `"html_url":"/demo-lab/-/packages/npm/portal/18.3.0",`,
		"data":       `"html_url":"data:text/html,x",`,
		"not a link": `"html_url":"portal",`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := packageChange(t, `{"action":"created","package":{"type":"npm","name":"portal","version":"1.0.0",`+link+packageRepository+`}}`)

			require.NotNil(t, got.Package)
			assert.Empty(t, got.Package.URL)
		})
	}
}

func TestWebhookChange_AContainerImage_IsKeptByItsTagNotItsDigest(t *testing.T) {
	t.Parallel()

	tagged := packageChange(t, `{"action":"created","package":{"type":"container","name":"portal","version":"v18.3.0",`+packageRepository+`}}`)
	digest := packageChange(t, `{"action":"created","package":{"type":"container","name":"portal","version":"sha256:abc",`+packageRepository+`}}`)

	require.NotNil(t, tagged.Package)
	assert.Equal(t, "container", tagged.Package.Type)
	assert.Equal(t, "v18.3.0", tagged.Package.Version)
	assert.Nil(t, digest.Package, "a digest names no release")
}

func TestWebhookChange_APackageWithoutATypeNameOrVersion_KeepsNothing(t *testing.T) {
	t.Parallel()

	for name, pkg := range map[string]string{
		"type":    `"name":"portal","version":"1"`,
		"name":    `"type":"npm","version":"1"`,
		"version": `"type":"npm","name":"portal"`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := packageChange(t, `{"action":"created","package":{`+pkg+`,`+packageRepository+`}}`)

			assert.Nil(t, got.Package)
		})
	}
}

func TestWebhookChange_APackageType_IsKeptInLowerCase(t *testing.T) {
	t.Parallel()

	got := packageChange(t, `{"action":"created","package":{"type":"NuGet","name":"portal","version":"1",`+packageRepository+`}}`)

	require.NotNil(t, got.Package)
	assert.Equal(t, "nuget", got.Package.Type)
}

func TestWebhookChange_APackageNoRepositoryHolds_IsNotAChange(t *testing.T) {
	t.Parallel()

	_, ok := forgejo.WebhookChange([]byte(`{"action":"created","package":{"type":"npm","name":"portal","version":"1"}}`))

	assert.False(t, ok)
}

func TestWebhookChange_APackageWithAnUnknownAction_KeepsNothing(t *testing.T) {
	t.Parallel()

	got := packageChange(t, npmPackage("yanked"))

	assert.Nil(t, got.Package)
	assert.Empty(t, factKinds(got))
}

func TestWebhookChange_ABodyThatNamesItsRepositoryTwice_TakesTheTopLevelOne(t *testing.T) {
	t.Parallel()

	got := packageChange(t, `{"action":"created","repository":{"full_name":"top/level","default_branch":"main"},"package":{"type":"npm","name":"p","version":"1",`+packageRepository+`}}`)

	assert.Equal(t, "top/level", got.Repo)
	require.NotNil(t, got.Package)
	assert.Equal(t, "top/level", got.Package.Repo)
}

func TestWebhookChange_APackageWithANullRepositoryKey_TakesTheOneInsideThePackage(t *testing.T) {
	t.Parallel()

	got := packageChange(t, `{"action":"created","repository":null,"organization":null,"sender":{"login":"u"},"package":{"type":"npm","name":"p","version":"1",`+packageRepository+`}}`)

	assert.Equal(t, "demo-lab/portal", got.Repo)
	require.NotNil(t, got.Package)
}
