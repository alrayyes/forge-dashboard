package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func releaseAt(tag, sha string) map[string]any {
	return map[string]any{"tagName": tag, "isDraft": false, "tagCommit": map[string]any{"oid": sha}}
}

func publishedTo(node map[string]any, address string) map[string]any {
	node["latestStatus"].(map[string]any)["environmentUrl"] = address

	return node
}

func registryReleases(t *testing.T, releases []map[string]any, nodes ...map[string]any) []dashboard.PublishedPackage {
	t.Helper()
	f, c := newDeploymentForge(t, nodes...)
	f.set(func() { f.releases = releases })

	return sweptRow(t, c).RegistryReleases
}

func TestFetch_MainBranch_RegistryReleases(t *testing.T) {
	t.Parallel()

	const at = "2026-12-19T10:00:00Z"
	releases := []map[string]any{releaseAt("v1.2.0", shaB), releaseAt("v1.1.0", shaA)}

	t.Run("a deployment of a release's tag to pypi is a pypi release", func(t *testing.T) {
		t.Parallel()
		got := registryReleases(t, releases,
			publishedTo(deployed("pypi", "ACTIVE", shaHead, tagRef("v1.2.0"), at), "https://pypi.org/p/demo-tool"))

		require.Len(t, got, 1)
		assert.Equal(t, dashboard.ForgeGitHub, got[0].Forge)
		assert.Equal(t, "alrayyes/a", got[0].Repo)
		assert.Equal(t, "pypi", got[0].Type)
		assert.Equal(t, "v1.2.0", got[0].Version)
		assert.Equal(t, "demo-tool", got[0].Name)
		assert.Equal(t, "https://pypi.org/p/demo-tool", got[0].URL)
		assert.False(t, got[0].At.IsZero())
	})

	t.Run("a deployment of a release's commit counts, older releases too", func(t *testing.T) {
		t.Parallel()
		got := registryReleases(t, releases,
			deployed("pypi", "ACTIVE", shaB, branchNamed("main"), at),
			deployed("pypi", "INACTIVE", shaA, branchNamed("main"), "2026-12-10T10:00:00Z"))

		require.Len(t, got, 2)
		assert.Equal(t, "v1.2.0", got[0].Version)
		assert.Equal(t, "v1.1.0", got[1].Version)
		assert.Empty(t, got[0].URL)
		assert.Empty(t, got[0].Name)
	})

	t.Run("packagist is the composer kind", func(t *testing.T) {
		t.Parallel()
		got := registryReleases(t, releases,
			publishedTo(deployed("packagist", "ACTIVE", shaB, branchNamed("main"), at), "https://packagist.org/packages/demo-lab/tool"))

		require.Len(t, got, 1)
		assert.Equal(t, "composer", got[0].Type)
		assert.Equal(t, "demo-lab/tool", got[0].Name)
		assert.Equal(t, "https://packagist.org/packages/demo-lab/tool", got[0].URL)
	})

	t.Run("an address that isn't the registry's package page is not linked", func(t *testing.T) {
		t.Parallel()
		for _, address := range []string{
			"https://example.com/p/demo-tool", "http://pypi.org/p/demo-tool", "https://pypi.org/",
			"https://test.pypi.org/p/demo-tool", "https://packagist.org/packages/demo-lab/tool",
		} {
			got := registryReleases(t, releases,
				publishedTo(deployed("pypi", "ACTIVE", shaB, branchNamed("main"), at), address))

			require.Len(t, got, 1, address)
			assert.Empty(t, got[0].URL, address)
			assert.Empty(t, got[0].Name, address)
		}
	})

	t.Run("nothing else is a release to a registry", func(t *testing.T) {
		t.Parallel()
		got := registryReleases(t, releases,
			deployed("pypi", "FAILURE", shaB, tagRef("v1.2.0"), at),
			deployed("pypi", "PENDING", shaA, tagRef("v1.1.0"), at),
			deployed("pypi", "ACTIVE", shaHead, branchNamed("main"), at),
			deployed("pypi", "ACTIVE", shaHead, tagRef("v9.0.0"), at),
			deployed("production", "ACTIVE", shaB, tagRef("v1.2.0"), at))

		assert.Empty(t, got)
	})

	t.Run("a repeated deployment of one release is listed once", func(t *testing.T) {
		t.Parallel()
		got := registryReleases(t, releases,
			deployed("pypi", "ACTIVE", shaB, tagRef("v1.2.0"), at),
			deployed("pypi", "INACTIVE", shaB, branchNamed("main"), at))

		assert.Len(t, got, 1)
	})

	t.Run("they cost no request beyond the deployments read", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("pypi", "ACTIVE", shaB, tagRef("v1.2.0"), at))
		f.set(func() { f.releases = releases })

		sweptRow(t, c)
		row := sweptRow(t, c)

		assert.Len(t, row.RegistryReleases, 1)
		assert.Equal(t, 1, f.reads())
		assert.Contains(t, f.queries[0].Query, "releases(")
		assert.Contains(t, f.queries[0].Query, "environmentUrl")
	})
}
