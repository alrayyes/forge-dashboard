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

func TestFetch_MainBranch_RegistryReleases_ManifestName(t *testing.T) {
	t.Parallel()

	const at = "2026-12-19T10:00:00Z"
	releases := []map[string]any{releaseAt("v1.2.0", shaB)}
	const pyproject = "refs/tags/v1.2.0:pyproject.toml"
	const composer = "refs/tags/v1.2.0:composer.json"

	read := func(t *testing.T, environment string, files map[string]string, address string) dashboard.PublishedPackage {
		t.Helper()
		node := deployed(environment, "ACTIVE", shaB, tagRef("v1.2.0"), at)
		if address != "" {
			publishedTo(node, address)
		}
		f, c := newDeploymentForge(t, node)
		f.set(func() { f.releases, f.files = releases, files })
		got := sweptRow(t, c).RegistryReleases
		require.Len(t, got, 1)

		return got[0]
	}

	t.Run("pyproject.toml names the pypi package of a deployment with no address", func(t *testing.T) {
		t.Parallel()
		got := read(t, "pypi", map[string]string{pyproject: "[build-system]\nrequires = []\n\n[project] # meta\nname = \"Demo_tool\" # the name\nversion = \"1.2.0\"\n"}, "")

		assert.Equal(t, "Demo_tool", got.Name)
		assert.Equal(t, "https://pypi.org/project/Demo_tool/1.2.0/", got.URL)
	})

	t.Run("a name in single quotes or under a dotted key is read", func(t *testing.T) {
		t.Parallel()
		for _, text := range []string{"[project]\nname = 'demo-tool'\n", "project.name = \"demo-tool\"\n"} {
			got := read(t, "pypi", map[string]string{pyproject: text}, "")

			assert.Equal(t, "demo-tool", got.Name, text)
		}
	})

	t.Run("composer.json names the packagist package", func(t *testing.T) {
		t.Parallel()
		got := read(t, "packagist", map[string]string{composer: `{"name":"demo-lab/tool","require":{}}`}, "")

		assert.Equal(t, "demo-lab/tool", got.Name)
		assert.Equal(t, "https://packagist.org/packages/demo-lab/tool", got.URL)
	})

	t.Run("an address that is not a package page does not stop the manifest", func(t *testing.T) {
		t.Parallel()
		got := read(t, "packagist", map[string]string{composer: `{"name":"demo-lab/tool"}`}, "https://example.com/")

		assert.Equal(t, "https://packagist.org/packages/demo-lab/tool", got.URL)
	})

	t.Run("a tag that is no version links the project, not a version of it", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("pypi", "ACTIVE", shaB, tagRef("demo-v1"), at))
		f.set(func() {
			f.releases = []map[string]any{releaseAt("demo-v1", shaB)}
			f.files = map[string]string{"refs/tags/demo-v1:pyproject.toml": "[project]\nname = \"demo\"\n"}
		})

		got := sweptRow(t, c).RegistryReleases

		require.Len(t, got, 1)
		assert.Equal(t, "https://pypi.org/project/demo/", got[0].URL)
	})

	t.Run("the deployment's package page wins, and no manifest is read", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t,
			publishedTo(deployed("pypi", "ACTIVE", shaB, tagRef("v1.2.0"), at), "https://pypi.org/p/from-address"))
		f.set(func() {
			f.releases, f.files = releases, map[string]string{pyproject: "[project]\nname = \"from-manifest\"\n"}
		})

		got := sweptRow(t, c).RegistryReleases

		require.Len(t, got, 1)
		assert.Equal(t, "https://pypi.org/p/from-address", got[0].URL)
		assert.Empty(t, f.manifestReads())
	})

	t.Run("no readable or valid name leaves the pill unlinked", func(t *testing.T) {
		t.Parallel()
		cases := []struct{ environment, path, text string }{
			{"pypi", pyproject, ""},
			{"pypi", pyproject, "[tool.poetry]\nname = \"demo\"\n"},
			{"pypi", pyproject, "[project]\ndynamic = [\"name\"]\n"},
			{"pypi", pyproject, "[project]\nname = \"../../evil\"\n"},
			{"pypi", pyproject, "[project]\nname = \"demo?x=1\"\n"},
			{"pypi", pyproject, "[project]\ndescription = \"\"\"\nname = \"inside-a-string\"\n\"\"\"\n"},
			{"packagist", composer, "not json"},
			{"packagist", composer, `{"name":"no-vendor"}`},
			{"packagist", composer, `{"name":"demo/../evil"}`},
		}
		for _, tc := range cases {
			got := read(t, tc.environment, map[string]string{tc.path: tc.text}, "")

			assert.Empty(t, got.URL, tc.text)
			assert.Empty(t, got.Name, tc.text)
		}
	})

	t.Run("a manifest read once is not read again, found or not", func(t *testing.T) {
		t.Parallel()
		for _, files := range []map[string]string{{pyproject: "[project]\nname = \"demo\"\n"}, nil} {
			f, c := newDeploymentForge(t, deployed("pypi", "ACTIVE", shaB, tagRef("v1.2.0"), at))
			f.set(func() { f.releases, f.files = releases, files })

			first := sweptRow(t, c).RegistryReleases
			c.ExpireDeployments()
			second := sweptRow(t, c).RegistryReleases

			assert.Equal(t, 2, f.reads())
			assert.Len(t, f.manifestReads(), 1)
			assert.Equal(t, first, second)
		}
	})

	t.Run("a moved tag is read again", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("pypi", "ACTIVE", shaB, tagRef("v1.2.0"), at))
		f.set(func() { f.releases = releases })
		sweptRow(t, c)

		f.set(func() { f.releases = []map[string]any{releaseAt("v1.2.0", shaA)} })
		c.ExpireDeployments()
		sweptRow(t, c)

		assert.Len(t, f.manifestReads(), 2)
	})

	t.Run("a failed manifest read is tried again", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t, deployed("pypi", "ACTIVE", shaB, tagRef("v1.2.0"), at))
		f.set(func() {
			f.releases, f.manifestsDown = releases, true
			f.files = map[string]string{pyproject: "[project]\nname = \"demo\"\n"}
		})
		got := sweptRow(t, c).RegistryReleases
		require.Len(t, got, 1)
		assert.Empty(t, got[0].URL)

		f.set(func() { f.manifestsDown = false })
		c.ExpireDeployments()
		got = sweptRow(t, c).RegistryReleases

		require.Len(t, got, 1)
		assert.Equal(t, "demo", got[0].Name)
	})

	t.Run("the releases of a repository share one request", func(t *testing.T) {
		t.Parallel()
		f, c := newDeploymentForge(t,
			deployed("pypi", "ACTIVE", shaB, tagRef("v1.2.0"), at),
			deployed("packagist", "ACTIVE", shaB, tagRef("v1.2.0"), at),
			deployed("pypi", "INACTIVE", shaA, tagRef("v1.1.0"), at))
		f.set(func() { f.releases = append([]map[string]any{releaseAt("v1.1.0", shaA)}, releases...) })

		sweptRow(t, c)

		require.Len(t, f.manifestReads(), 1)
		assert.Len(t, f.manifestReads()[0].Variables, 9)
	})
}
