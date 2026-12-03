package api_test

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// forgejoDeliveryFrom sends a signed Forgejo delivery for alrayyes/tempus-fugit
// whose repository lives at htmlURL, and returns the status.
func forgejoDeliveryFrom(t *testing.T, srvURL, token, secret, htmlURL string) int {
	t.Helper()
	body := []byte(`{"action":"opened","repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit","html_url":"` +
		htmlURL + `","owner":{"login":"alrayyes"}}}`)
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/forgejo/"+token, strings.NewReader(string(body)))
	require.NoError(t, err)
	req.Header.Set("X-Forgejo-Signature", hexHMAC(body, secret))
	req.Header.Set("X-Forgejo-Event", "issues")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()

	return resp.StatusCode
}

// rootURLSource lists alrayyes/tempus-fugit on Forgejo at the page address the
// instance itself gives repositories (its ROOT_URL).
type rootURLSource struct{ pageURL string }

func (s rootURLSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: "alrayyes/tempus-fugit", URL: s.pageURL}},
	}
}
func (rootURLSource) Forge() dashboard.Forge { return dashboard.ForgeForgejo }

// replacedInstanceServer saves savedURL as the Forgejo instance, with a board
// that lists the repository at pageURL, and returns what a delivery needs.
func replacedInstanceServer(t *testing.T, savedURL, pageURL string) (srvURL, token, secret string, settings *settingspkg.Store) {
	t.Helper()
	srvURL, sessionCookie, service := newTestServerWithService(t, rootURLSource{pageURL: pageURL}, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Millisecond, f).Stop
	})
	require.Eventually(t, func() bool { return len(service.Get().Repos) == 1 }, time.Second, 5*time.Millisecond)
	token, secret = webhookCredentials(t, srvURL, sessionCookie)
	store, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)
	settings = store.(*settingspkg.Store)
	require.NoError(t, settings.SaveForgejoLink(t.Context(), settingspkg.ForgejoLink{Instance: savedURL, Account: "alice"}))

	return srvURL, token, secret, settings
}

func deliveryRecorded(t *testing.T, settings *settingspkg.Store) bool {
	t.Helper()
	seen, err := settings.WebhookDeliveries(t.Context())
	require.NoError(t, err)
	_, ok := seen[settingspkg.WebhookDeliveryKey("forgejo", "alrayyes/tempus-fugit")]

	return ok
}

func TestForgejoWebhook_FromAReplacedInstance_ChangesNothingOnTheNewOne(t *testing.T) {
	t.Parallel()

	srvURL, token, secret, settings := replacedInstanceServer(t, "https://new.example.com", "https://new.example.com/alrayyes/tempus-fugit")

	status := forgejoDeliveryFrom(t, srvURL, token, secret, "https://old.example.com/alrayyes/tempus-fugit")

	assert.Equal(t, http.StatusNoContent, status, "the old instance is answered, so it doesn't retry")
	assert.False(t, deliveryRecorded(t, settings), "a delivery from the old instance is not history of the new one's repository")

	assert.Equal(t, http.StatusNoContent, forgejoDeliveryFrom(t, srvURL, token, secret, "https://NEW.example.com:443/alrayyes/tempus-fugit"))
	assert.True(t, deliveryRecorded(t, settings), "the new instance's own delivery counts")
}

// Forgejo writes repository addresses from its own ROOT_URL, which needn't be
// the address the dashboard dials (a container name, plain http behind a proxy).
func TestForgejoWebhook_FromTheInstanceUnderItsOwnRootURL_IsProcessed(t *testing.T) {
	t.Parallel()

	srvURL, token, secret, settings := replacedInstanceServer(t, "http://forgejo:3000", "https://git.example.com/alrayyes/tempus-fugit")

	assert.Equal(t, http.StatusNoContent, forgejoDeliveryFrom(t, srvURL, token, secret, "https://git.example.com/alrayyes/tempus-fugit"))
	assert.True(t, deliveryRecorded(t, settings), "a delivery under the instance's own address is not dropped")
}

func TestForgejoWebhook_FromAReplacedInstance_IsStillIgnoredWhenTheDialAddressDiffersFromRootURL(t *testing.T) {
	t.Parallel()

	srvURL, token, secret, settings := replacedInstanceServer(t, "http://forgejo:3000", "https://git.example.com/alrayyes/tempus-fugit")

	assert.Equal(t, http.StatusNoContent, forgejoDeliveryFrom(t, srvURL, token, secret, "https://old.example.com/alrayyes/tempus-fugit"))
	assert.False(t, deliveryRecorded(t, settings))
}

func TestForgejoWebhook_ForARepositoryTheBoardDoesNotKnow_IsProcessed(t *testing.T) {
	t.Parallel()

	srvURL, token, secret, settings := replacedInstanceServer(t, "https://new.example.com", "https://new.example.com/alrayyes/other")

	assert.Equal(t, http.StatusNoContent, forgejoDeliveryFrom(t, srvURL, token, secret, "https://git.example.com/alrayyes/tempus-fugit"))
	assert.True(t, deliveryRecorded(t, settings), "nothing says it is from another instance, so it is not dropped")
}

// Right after a move the board can still list the repository at the old page
// address. A delivery under the saved address is the saved instance's own.
func TestForgejoWebhook_FromTheSavedAddress_IsProcessedWhateverPageAddressTheBoardHolds(t *testing.T) {
	t.Parallel()

	srvURL, token, secret, settings := replacedInstanceServer(t, "https://new.example.com", "https://old.example.com/alrayyes/tempus-fugit")

	assert.Equal(t, http.StatusNoContent, forgejoDeliveryFrom(t, srvURL, token, secret, "https://new.example.com/alrayyes/tempus-fugit"))
	assert.True(t, deliveryRecorded(t, settings), "a delivery from the saved instance is not dropped on a stale board")
}
