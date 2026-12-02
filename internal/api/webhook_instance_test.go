package api_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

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

func TestForgejoWebhook_FromAReplacedInstance_ChangesNothingOnTheNewOne(t *testing.T) {
	t.Parallel()

	srvURL, calls, sessionCookie := newTestServerWithCountingSource(t)
	token, secret := webhookCredentials(t, srvURL, sessionCookie)
	store, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)
	settings := store.(*settingspkg.Store)
	require.NoError(t, settings.SaveForgejoLink(t.Context(), settingspkg.ForgejoLink{Instance: "https://new.example.com", Account: "alice"}))
	before := calls.Load()

	status := forgejoDeliveryFrom(t, srvURL, token, secret, "https://old.example.com/alrayyes/tempus-fugit")

	assert.Equal(t, http.StatusNoContent, status, "the old instance is answered, so it doesn't retry")
	seen, err := settings.WebhookDeliveries(t.Context())
	require.NoError(t, err)
	assert.NotContains(t, seen, settingspkg.WebhookDeliveryKey("forgejo", "alrayyes/tempus-fugit"),
		"a delivery from the old instance is not history of the new one's repository")
	time.Sleep(50 * time.Millisecond)
	assert.Equal(t, before, calls.Load(), "and it starts no refresh")

	assert.Equal(t, http.StatusNoContent, forgejoDeliveryFrom(t, srvURL, token, secret, "https://NEW.example.com:443/alrayyes/tempus-fugit"))
	seen, err = settings.WebhookDeliveries(t.Context())
	require.NoError(t, err)
	assert.Contains(t, seen, settingspkg.WebhookDeliveryKey("forgejo", "alrayyes/tempus-fugit"), "the new instance's own delivery counts")
}
