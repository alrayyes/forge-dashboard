package api_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// forgejoPackageBody is a Forgejo package delivery: the repository is inside
// the package, and the body has no repository key.
func forgejoPackageBody(action, version string) string {
	return `{"action":"` + action + `","package":{"type":"npm","name":"portal","version":"` + version + `",` +
		`"html_url":"https://forge.example/demo-lab/-/packages/npm/portal/` + version + `","created_at":"2026-12-21T09:00:00Z",` +
		`"repository":{"name":"portal","full_name":"demo-lab/portal","default_branch":"main","owner":{"login":"demo-lab"}}}}`
}

func newForgejoPackageServer(t *testing.T) (srvURL string, cookie *http.Cookie, deliver func(body string)) {
	t.Helper()
	srvURL, cookie = newTestServerWithForgeSource(t, dashboard.ForgeForgejo, &fakeSourceWithoutCloseSupport{forge: dashboard.ForgeForgejo})
	stored, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)
	store, ok := stored.(*settingspkg.Store)
	require.True(t, ok)
	token, secret, err := store.EnsureWebhookCredentials(t.Context())
	require.NoError(t, err)

	return srvURL, cookie, func(body string) {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/forgejo/"+token, strings.NewReader(body))
		require.NoError(t, err)
		req.Header.Set("X-Forgejo-Event", "package")
		req.Header.Set("X-Forgejo-Signature", hexHMAC([]byte(body), secret))
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusNoContent, resp.StatusCode)
	}
}

func TestPackages_AForgejoPackageDeliveredIsListedWithItsTypeAndVersion(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newForgejoPackageServer(t)

	deliver(forgejoPackageBody("created", "2.4.1"))

	got := listPackages(t, srvURL, cookie)
	require.Len(t, got.Packages, 1)
	assert.Equal(t, dashboard.ForgeForgejo, got.Packages[0].Forge)
	assert.Equal(t, "demo-lab/portal", got.Packages[0].Repo)
	assert.Equal(t, "npm", got.Packages[0].Type)
	assert.Equal(t, "2.4.1", got.Packages[0].Version)
	assert.Equal(t, "https://forge.example/demo-lab/-/packages/npm/portal/2.4.1", got.Packages[0].URL)
}

func TestPackages_AForgejoPackageDeleted_LeavesTheListWithoutThatVersion(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newForgejoPackageServer(t)
	deliver(forgejoPackageBody("created", "2.4.1"))
	deliver(forgejoPackageBody("created", "2.4.2"))

	deliver(forgejoPackageBody("deleted", "2.4.1"))

	got := listPackages(t, srvURL, cookie)
	require.Len(t, got.Packages, 1)
	assert.Equal(t, "2.4.2", got.Packages[0].Version)
}
