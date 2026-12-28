package api_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type recordingSender struct {
	mu   sync.Mutex
	sent []push.Subscription
}

func (r *recordingSender) Send(_ context.Context, to push.Subscription, _ []byte, _ push.VAPID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.sent = append(r.sent, to)

	return nil
}

func (r *recordingSender) endpoints() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []string{}
	for _, s := range r.sent {
		out = append(out, s.Endpoint)
	}

	return out
}

const notificationsURL = "/api/v1/settings/notifications"

const phoneBody = `{"endpoint":"https://push.example/phone","keys":{"p256dh":"k1","auth":"a1"}}`

func newNotificationsServer(t *testing.T) (*httptest.Server, *recordingSender) {
	t.Helper()
	sender := &recordingSender{}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0, func(d *api.Deps) {
		d.Push = push.NewService(d.SettingsStore, sender, push.GenerateVAPID)
	})

	return srv, sender
}

func TestNotifications_RequireASession(t *testing.T) {
	t.Parallel()
	srv, _ := newNotificationsServer(t)

	resp := doJSON(t, http.MethodGet, srv.URL+notificationsURL, "", nil)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestNotificationsGet_GivesTheKeyAndTheDefaults(t *testing.T) {
	t.Parallel()
	srv, _ := newNotificationsServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodGet, srv.URL+notificationsURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var got api.NotificationsResponse
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&got))

	assert.NotEmpty(t, got.VAPIDPublicKey)
	assert.Equal(t, push.DefaultPreferences(), got.Events)
}

func TestNotificationsPut_ThenGet_RoundTrips(t *testing.T) {
	t.Parallel()
	srv, _ := newNotificationsServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	body := `{"branchRed":false,"branchGreen":true,"reviewRequested":false,"securityAlert":true,"runHeld":false,"scheduledRunFailed":true}`

	put := doJSON(t, http.MethodPut, srv.URL+notificationsURL, body, cookie)
	require.Equal(t, http.StatusOK, put.StatusCode)
	_ = put.Body.Close()
	resp := doJSON(t, http.MethodGet, srv.URL+notificationsURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	var got api.NotificationsResponse
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&got))

	assert.Equal(t, push.Preferences{
		BranchGreen: true, SecurityAlert: true, ScheduledRunFailed: true,
		// Not in the body, so left as they were.
		RunnerOffline: true, MirrorFailed: true,
		OwnChangesRequested: true, OwnChecksFailed: true, OwnConflict: true, OwnDequeued: true,
		MentionedOrAssigned: true,
		DeploymentFailed:    true,
		ActionsAllowanceLow: true, VulnerabilityReported: true,
		AccessChanged:       true,
		AccessTokenExpiring: true,
	}, got.Events)
}

func TestNotificationsPut_AKindLeftOutKeepsItsChoice(t *testing.T) {
	t.Parallel()
	srv, _ := newNotificationsServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	put := doJSON(t, http.MethodPut, srv.URL+notificationsURL, `{"branchRed":false}`, cookie)
	defer func() { _ = put.Body.Close() }()
	require.Equal(t, http.StatusOK, put.StatusCode)
	var got api.NotificationsResponse
	require.NoError(t, json.NewDecoder(put.Body).Decode(&got))

	want := push.DefaultPreferences()
	want.BranchRed = false
	assert.Equal(t, want, got.Events)
}

func TestNotificationsPut_RefusesABodyThatIsNotChoices(t *testing.T) {
	t.Parallel()
	srv, _ := newNotificationsServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPut, srv.URL+notificationsURL, "nope", cookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
}

func TestNotificationsSubscription_SaveTestAndRemove(t *testing.T) {
	t.Parallel()
	srv, sender := newNotificationsServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	save := doJSON(t, http.MethodPut, srv.URL+notificationsURL+"/subscription", phoneBody, cookie)
	require.Equal(t, http.StatusNoContent, save.StatusCode)
	_ = save.Body.Close()
	test := doJSON(t, http.MethodPost, srv.URL+notificationsURL+"/test", `{"endpoint":"https://push.example/phone"}`, cookie)
	require.Equal(t, http.StatusNoContent, test.StatusCode)
	_ = test.Body.Close()
	assert.Equal(t, []string{"https://push.example/phone"}, sender.endpoints())

	del := doJSON(t, http.MethodDelete, srv.URL+notificationsURL+"/subscription", `{"endpoint":"https://push.example/phone"}`, cookie)
	require.Equal(t, http.StatusNoContent, del.StatusCode)
	_ = del.Body.Close()
	again := doJSON(t, http.MethodPost, srv.URL+notificationsURL+"/test", `{"endpoint":"https://push.example/phone"}`, cookie)
	defer func() { _ = again.Body.Close() }()
	assert.Equal(t, http.StatusNotFound, again.StatusCode)
}

func TestNotificationsSubscription_RefusesWhatIsNotASubscription(t *testing.T) {
	t.Parallel()
	srv, _ := newNotificationsServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	for name, body := range map[string]string{
		"plain http": `{"endpoint":"http://push.example/x","keys":{"p256dh":"k","auth":"a"}}`,
		"no keys":    `{"endpoint":"https://push.example/x"}`,
		"not json":   "nope",
		"loopback":   `{"endpoint":"https://127.0.0.1/x","keys":{"p256dh":"k","auth":"a"}}`,
		"metadata":   `{"endpoint":"https://169.254.169.254/x","keys":{"p256dh":"k","auth":"a"}}`,
		"endless":    `{"endpoint":"https://push.example/` + strings.Repeat("x", 3000) + `","keys":{"p256dh":"k","auth":"a"}}`,
	} {
		resp := doJSON(t, http.MethodPut, srv.URL+notificationsURL+"/subscription", body, cookie)
		assert.Equal(t, http.StatusBadRequest, resp.StatusCode, name)
		_ = resp.Body.Close()
	}
}

func TestNotificationsSubscription_TooManyDevicesIsAConflict(t *testing.T) {
	t.Parallel()
	srv, _ := newNotificationsServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	put := func(i int) int {
		body := fmt.Sprintf(`{"endpoint":"https://push.example/%d","keys":{"p256dh":"k","auth":"a"}}`, i)
		resp := doJSON(t, http.MethodPut, srv.URL+notificationsURL+"/subscription", body, cookie)
		defer func() { _ = resp.Body.Close() }()

		return resp.StatusCode
	}
	for i := range push.MaxDevices {
		require.Equal(t, http.StatusNoContent, put(i))
	}

	assert.Equal(t, http.StatusConflict, put(push.MaxDevices))
}

func TestNotifications_WithoutAServiceAnswerUnavailable(t *testing.T) {
	t.Parallel()
	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodGet, srv.URL+notificationsURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusServiceUnavailable, resp.StatusCode)
}
