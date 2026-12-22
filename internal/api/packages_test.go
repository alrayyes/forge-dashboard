package api_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const npmPackageBody = `{"action":"published","package":{"name":"portal","package_type":"NPM","html_url":"https://github.com/demo-lab/portal/packages/1","package_version":{"version":"2.4.1"}},` + accessRepoBody + `}`

type packageList struct {
	Packages []dashboard.PublishedPackage `json:"packages"`
}

func listPackages(t *testing.T, srvURL string, cookie *http.Cookie) packageList {
	t.Helper()
	status, caching, body := accessCall(t, http.MethodGet, srvURL+"/api/v1/packages", cookie, "")
	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "no-store", caching)
	var got packageList
	require.NoError(t, json.Unmarshal([]byte(body), &got))

	return got
}

func TestPackages_APackageDeliveredIsListedWithItsTypeAndVersion(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newAccessServer(t)

	deliver("package", npmPackageBody)

	got := listPackages(t, srvURL, cookie)
	require.Len(t, got.Packages, 1)
	assert.Equal(t, "npm", got.Packages[0].Type)
	assert.Equal(t, "2.4.1", got.Packages[0].Version)
	assert.Equal(t, "demo-lab/portal", got.Packages[0].Repo)
	assert.False(t, got.Packages[0].At.IsZero())
}

func TestPackages_AGitHubPackageDeleted_LeavesTheListWithoutThatVersion(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newAccessServer(t)
	gone := strings.Replace(npmPackageBody, "published", "deleted", 1)
	other := strings.Replace(npmPackageBody, "2.4.1", "2.4.2", 1)
	deliver("package", npmPackageBody)
	deliver("package", other)

	deliver("package", gone)

	got := listPackages(t, srvURL, cookie)
	require.Len(t, got.Packages, 1)
	assert.Equal(t, "2.4.2", got.Packages[0].Version)
}

func TestPackages_NoneDelivered_IsAnEmptyList(t *testing.T) {
	t.Parallel()
	srvURL, cookie, _ := newAccessServer(t)

	assert.Empty(t, listPackages(t, srvURL, cookie).Packages)
}

func TestPackages_RefuseAnythingButASession(t *testing.T) {
	t.Parallel()
	srvURL, cookie, _ := newAccessServer(t)
	token := createAPIToken(t, srvURL, cookie)

	withToken, _, _ := accessCall(t, http.MethodGet, srvURL+"/api/v1/packages", nil, token)
	anonymous, _, _ := accessCall(t, http.MethodGet, srvURL+"/api/v1/packages", nil, "")

	assert.Equal(t, http.StatusForbidden, withToken)
	assert.Equal(t, http.StatusUnauthorized, anonymous)
}
