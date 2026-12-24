package api_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type registryReleaseSource struct{ releases []dashboard.PublishedPackage }

func (s *registryReleaseSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *registryReleaseSource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		MainBranches: []dashboard.MainBranch{{
			Forge: dashboard.ForgeGitHub, FullName: "demo-lab/portal", FailingJobs: []string{},
			RegistryReleases: s.releases,
		}},
	}
}

func TestPackages_ADeploymentsRegistryReleaseIsListed(t *testing.T) {
	t.Parallel()
	release := dashboard.PublishedPackage{Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal", Type: "pypi", Version: "v2.4.1"}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &registryReleaseSource{releases: []dashboard.PublishedPackage{release}})

	got := listPackages(t, srvURL, cookie)

	require.Len(t, got.Packages, 1)
	assert.Equal(t, "pypi", got.Packages[0].Type)
	assert.Equal(t, "v2.4.1", got.Packages[0].Version)
}

func TestPackages_AReleaseAWebhookAlreadyReported_IsListedOnce(t *testing.T) {
	t.Parallel()
	release := dashboard.PublishedPackage{Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal", Type: "npm", Version: "v2.4.1"}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &registryReleaseSource{releases: []dashboard.PublishedPackage{release}})
	token, secret := webhookCredentials(t, srvURL, cookie)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(npmPackageBody))
	require.NoError(t, err)
	req.Header.Set("X-GitHub-Event", "package")
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(npmPackageBody), secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	got := listPackages(t, srvURL, cookie)

	require.Len(t, got.Packages, 1)
	assert.Equal(t, "2.4.1", got.Packages[0].Version)
}
