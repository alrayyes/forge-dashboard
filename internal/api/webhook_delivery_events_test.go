package api_test

import (
	"cmp"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// deliveryServer serves an account that has a webhook token and secret and a
// running dashboard. breakSettings stops the dashboard and leaves settings that
// no longer read, so no delivery can start it again.
func deliveryServer(t *testing.T, sink *eventSink) (srvURL, token, secret string, breakSettings func(), store *settingspkg.Store) {
	t.Helper()

	srv, service, _, store, db := newTestServerWithDatabase(t, func(settingspkg.Credentials) []dashboard.Source {
		return []dashboard.Source{&staticHasWebhookSource{}}
	}, false, 0, func(d *api.Deps) { d.ServerEvents = sink })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://placeholder-token.test"}`, cookie)
	require.Equal(t, http.StatusOK, status)
	token, secret = webhookCredentials(t, srv.URL, cookie)

	return srv.URL, token, secret, func() {
		service.Stop()
		_, err := db.ExecContext(t.Context(), `UPDATE settings SET hide_dependency_dashboard = 'not-a-bool'`)
		require.NoError(t, err)
	}, store
}

const deliveryID = "72d3162e-cc78-11e3-81ab-4c9367dc0958"

// deliver posts body as a GitHub push delivery signed with secret.
func deliver(t *testing.T, srvURL, token, secret, body string, headers map[string]string) int {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
	req.Header.Set("X-GitHub-Event", "push")
	req.Header.Set("X-GitHub-Delivery", deliveryID)
	req.Header.Set("X-Request-Id", "trace-12345678")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()

	return resp.StatusCode
}

// deliveryEvents waits for a webhook event: the answer can reach the client
// before the handler has recorded it.
func deliveryEvents(t *testing.T, sink *eventSink) []serverevent.Event {
	t.Helper()
	var got []serverevent.Event
	require.Eventually(t, func() bool {
		got = nil
		for _, e := range sink.events() {
			if e.Type == serverevent.TypeWebhook {
				got = append(got, e)
			}
		}

		return len(got) > 0
	}, pollBudget, 10*time.Millisecond)

	return got
}

const pushBody = `{"ref":"refs/heads/main","repository":{"full_name":"alrayyes/tempus-fugit","name":"tempus-fugit",` +
	`"owner":{"login":"alrayyes"}},"head_commit":{"message":"payload-marker"}}`

func TestServerEvents_AWebhookDeliveryIsRecordedWithoutItsPayloadOrSecrets(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	srvURL, token, secret, _, _ := deliveryServer(t, sink)

	require.Equal(t, http.StatusNoContent, deliver(t, srvURL, token, secret, pushBody, nil))

	got := deliveryEvents(t, sink)
	require.Len(t, got, 1)
	e := got[0]
	assert.Equal(t, "delivery", e.Subject)
	assert.Equal(t, "accepted", e.Code)
	assert.Equal(t, serverevent.SeverityInfo, e.Severity)
	assert.Equal(t, map[string]string{
		"forge": "github", "event": "push", "delivery": deliveryID,
		"repo": "alrayyes/tempus-fugit", "request_id": "trace-12345678",
	}, e.Attrs)

	for _, event := range sink.events() {
		written := eventText(event)
		for _, leak := range []string{token, secret, hexHMAC([]byte(pushBody), secret), "payload-marker"} {
			assert.NotContains(t, written, leak)
		}
		assert.NotContains(t, event.Subject, "/api/webhooks/", "an accepted delivery is one event, not a request event too")
	}
}

// deliveryRows is every row the deliveries made: their own events, and any
// request event of a webhook route.
func deliveryRows(sink *eventSink) (rows []serverevent.Event) {
	for _, e := range sink.events() {
		if e.Type == serverevent.TypeWebhook || strings.Contains(e.Subject, "/api/webhooks/") {
			rows = append(rows, e)
		}
	}

	return rows
}

// refusal is a delivery the server doesn't act on. Its empty fields mean the
// account's own token and secret, and an ordinary push.
type refusal struct {
	broken        bool // settings that no longer read
	token, secret string
	body          string
}

// send makes the delivery r describes and returns what answered and every row
// it made.
func (r refusal) send(t *testing.T) (status int, got []serverevent.Event) {
	t.Helper()

	sink := &eventSink{}
	srvURL, token, secret, breakSettings, _ := deliveryServer(t, sink)
	if r.broken {
		breakSettings()
	}
	status = deliver(t, srvURL, cmp.Or(r.token, token), cmp.Or(r.secret, secret), cmp.Or(r.body, pushBody), nil)
	deliveryEvents(t, sink)

	return status, deliveryRows(sink)
}

func TestServerEvents_ARefusedOrIgnoredDeliverySaysWhy(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		refusal  refusal
		status   int
		code     string
		severity serverevent.Severity
	}{
		"a bad signature": {
			refusal: refusal{secret: "not-the-secret"},
			status:  http.StatusUnauthorized, code: "refused_signature", severity: serverevent.SeverityWarn,
		},
		"a token nobody has": {
			refusal: refusal{token: "no-such-token"},
			status:  http.StatusNotFound, code: "unknown_token", severity: serverevent.SeverityWarn,
		},
		"a body over the limit": {
			refusal: refusal{body: strings.Repeat("a", 5<<20+1)},
			status:  http.StatusBadRequest, code: "unreadable", severity: serverevent.SeverityWarn,
		},
		"no dashboard to start": {
			refusal: refusal{broken: true},
			status:  http.StatusNoContent, code: "ignored_no_dashboard", severity: serverevent.SeverityInfo,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			status, got := tc.refusal.send(t)

			require.Equal(t, tc.status, status)
			require.Len(t, got, 1)
			assert.Equal(t, serverevent.TypeWebhook, got[0].Type)
			assert.Equal(t, tc.code, got[0].Code)
			assert.Equal(t, tc.status, got[0].Status)
			assert.Equal(t, http.MethodPost, got[0].Method)
			assert.Equal(t, tc.severity, got[0].Severity)
			assert.Equal(t, "github", got[0].Attrs["forge"])
			if status != http.StatusNoContent {
				assert.NotContains(t, got[0].Attrs, "repo", "an unverified body names nothing")
			}
		})
	}
}

// Headers aren't signed, so only a value shaped like an event name or a
// delivery id is kept.
func TestServerEvents_AnOddDeliveryHeaderIsNotStored(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	srvURL, token, _, _, _ := deliveryServer(t, sink)

	deliver(t, srvURL, token, "not-the-secret", pushBody, map[string]string{
		"X-GitHub-Event": "someone@example.com", "X-GitHub-Delivery": "Bearer header-secret",
	})

	got := deliveryEvents(t, sink)
	assert.NotContains(t, got[0].Attrs, "event")
	assert.NotContains(t, got[0].Attrs, "delivery")
}

// A GitHub App can be public, so a signed delivery can come from an
// installation the account doesn't have. Its repository isn't named.
func TestServerEvents_ARepositoryIsNamedOnlyForAnInstallationTheAccountHas(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		installation int64
		named        bool
	}{
		"one the account has": {installation: 42, named: true},
		"somebody else's":     {installation: 77},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			sink := &eventSink{}
			srvURL, token, secret, _, store := deliveryServer(t, sink)
			require.NoError(t, store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 42, AccountLogin: "alrayyes"}))
			body := fmt.Sprintf(`{"installation":{"id":%d},`, tc.installation) + strings.TrimPrefix(pushBody, "{")

			require.Equal(t, http.StatusNoContent, deliver(t, srvURL, token, secret, body, nil))

			got := deliveryEvents(t, sink)
			assert.Equal(t, "accepted", got[0].Code)
			_, named := got[0].Attrs["repo"]
			assert.Equal(t, tc.named, named)
		})
	}
}

func TestServerEvents_AnInstallationDeliveryIsRecorded(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	srvURL, token, secret, _, _ := deliveryServer(t, sink)

	require.Equal(t, http.StatusNoContent, deliver(t, srvURL, token, secret,
		`{"action":"deleted","installation":{"id":42}}`, map[string]string{"X-GitHub-Event": "installation"}))

	got := deliveryEvents(t, sink)
	assert.Equal(t, "accepted", got[0].Code)
	assert.Equal(t, "installation", got[0].Attrs["event"])
}

func TestServerEvents_ADeliveryFromAnotherInstanceSaysSoAndNamesNoRepository(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	srv, service, _, settings := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source {
		return []dashboard.Source{rootURLSource{pageURL: "https://new.example.com/alrayyes/tempus-fugit"}}
	}, false, 0, func(d *api.Deps) { d.ServerEvents = sink })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://placeholder-token.test"}`, cookie)
	require.Equal(t, http.StatusOK, status)
	require.Eventually(t, func() bool { return len(service.Get().Repos) == 1 }, pollBudget, 10*time.Millisecond)
	token, secret := webhookCredentials(t, srv.URL, cookie)
	require.NoError(t, settings.SaveForgejoLink(t.Context(),
		settingspkg.ForgejoLink{Instance: "https://new.example.com", Account: "alice"}))

	require.Equal(t, http.StatusNoContent,
		forgejoDeliveryFrom(t, srv.URL, token, secret, "https://old.example.com/alrayyes/tempus-fugit"))

	got := deliveryEvents(t, sink)
	assert.Equal(t, "ignored_other_instance", got[0].Code)
	assert.Equal(t, "forgejo", got[0].Attrs["forge"])
	assert.NotContains(t, got[0].Attrs, "repo")
}
