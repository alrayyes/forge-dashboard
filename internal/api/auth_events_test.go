package api_test

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (s *eventSink) authEvents(step string) []serverevent.Event {
	var got []serverevent.Event
	for _, e := range s.events() {
		if e.Type == serverevent.TypeAuth && (step == "" || e.Subject == step) {
			got = append(got, e)
		}
	}

	return got
}

// waitAuth waits for n events of a step: an answer can reach the client before
// the server has recorded it.
func waitAuth(t *testing.T, sink *eventSink, step string, n int) []serverevent.Event {
	t.Helper()
	require.Eventually(t, func() bool { return len(sink.authEvents(step)) >= n }, pollBudget, 10*time.Millisecond,
		"events of step %q: %v", step, sink.events())
	got := sink.authEvents(step)
	require.Len(t, got, n)

	return got
}

func authEventServer(t *testing.T) (string, *eventSink, *testClock, *http.Cookie) {
	t.Helper()
	sink := &eventSink{}
	clock := &testClock{now: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	srv, _, _, _, _, _ := newTestServerWithDatabase(t, noSources, false, 0, func(d *api.Deps) {
		d.ServerEvents = sink
		d.AuthEventsNow = clock.Now
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)

	return srv.URL, sink, clock, cookie
}

func authStatus(t *testing.T, method, address, body string, cookie *http.Cookie) int {
	t.Helper()
	resp := doJSON(t, method, address, body, cookie)
	_ = resp.Body.Close()

	return resp.StatusCode
}

func registrationEvent(t *testing.T) serverevent.Event {
	t.Helper()
	_, sink, _, _ := authEventServer(t)

	return waitAuth(t, sink, "register", 1)[0]
}

func TestAuthEvents_ARegistrationIsRecordedAsDone(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "done", registrationEvent(t).Code)
}

func TestAuthEvents_ARegistrationIsInfoSeverity(t *testing.T) {
	t.Parallel()

	assert.Equal(t, serverevent.SeverityInfo, registrationEvent(t).Severity)
}

func TestAuthEvents_ARegistrationNamesThePasskeyProvider(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "passkey", registrationEvent(t).Attrs["provider"])
}

func TestAuthEvents_ARegistrationCarriesTheRequestID(t *testing.T) {
	t.Parallel()

	assert.NotEmpty(t, registrationEvent(t).Attrs["request_id"])
}

func TestAuthEvents_ARegistrationRecordsTheStatus(t *testing.T) {
	t.Parallel()

	assert.Equal(t, http.StatusOK, registrationEvent(t).Status)
}

func TestAuthEvents_ARegistrationIsNotAnonymous(t *testing.T) {
	t.Parallel()

	assert.NotEqual(t, "anonymous", registrationEvent(t).Actor)
}

func TestAuthEvents_ARegistrationOnAClosedServerIsRecordedAsRefused(t *testing.T) {
	t.Parallel()
	srv, sink, _, _ := authEventServer(t)

	require.Equal(t, http.StatusForbidden, authStatus(t, http.MethodPost, srv+"/api/v1/auth/register/begin", "", nil))

	e := waitAuth(t, sink, "register", 2)[1]
	assert.Equal(t, "refused", e.Code)
	assert.Equal(t, serverevent.SeverityWarn, e.Severity)
	assert.Equal(t, "anonymous", e.Actor)
}

func TestAuthEvents_AServerFailureIsAnError(t *testing.T) {
	t.Parallel()
	sink := &eventSink{}
	srv, _, _, _, db, _ := newTestServerWithDatabase(t, noSources, false, 0, func(d *api.Deps) {
		d.ServerEvents = sink
	})
	require.NoError(t, db.Close())

	require.Equal(t, http.StatusInternalServerError,
		authStatus(t, http.MethodPost, srv.URL+"/api/v1/auth/register/begin", "", nil))

	e := waitAuth(t, sink, "register", 1)[0]
	assert.Equal(t, "error", e.Code)
	assert.Equal(t, serverevent.SeverityError, e.Severity)
}

func TestAuthEvents_AFloodOfFailedSignInsIsOneEventAWindow(t *testing.T) {
	t.Parallel()
	srv, sink, clock, _ := authEventServer(t)
	attempt := func() {
		require.Equal(t, http.StatusBadRequest,
			authStatus(t, http.MethodPost, srv+"/api/v1/auth/login/finish", `{"id":"made-up-credential"}`, nil))
	}

	for range 20 {
		attempt()
	}

	first := waitAuth(t, sink, "sign_in", 1)[0]
	assert.Equal(t, "refused", first.Code)
	assert.Equal(t, serverevent.SeverityWarn, first.Severity)
	assert.Equal(t, "anonymous", first.Actor)
	for _, e := range sink.events() {
		assert.NotEqual(t, "POST /api/v1/auth/login/finish", e.Subject, "the auth event stands for the request")
	}
	assert.NotContains(t, fmt.Sprintf("%+v", sink.events()), "made-up-credential")

	clock.advance(5 * time.Minute)
	attempt()

	assert.Equal(t, "19", waitAuth(t, sink, "sign_in", 2)[1].Attrs["suppressed"])
}

func TestAuthEvents_ARateLimitedSignInIsRecorded(t *testing.T) {
	t.Parallel()
	clock := &testClock{now: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	limiter := limiterFor(1, time.Hour, clock)
	sink := &eventSink{}
	srv, _, _, _, _, _ := newTestServerWithDatabase(t, noSources, false, 0, func(d *api.Deps) {
		d.ServerEvents = sink
		d.AuthLimiter = limiter
	})

	for range 5 {
		authStatus(t, http.MethodPost, srv.URL+"/api/v1/auth/login/begin", "", nil)
	}

	require.Eventually(t, func() bool {
		for _, e := range sink.authEvents("sign_in") {
			if e.Code == "rate_limited" {
				return true
			}
		}

		return false
	}, pollBudget, 10*time.Millisecond)
	assert.Len(t, sink.authEvents("sign_in"), 2, "the one refusal before the limit and one for the limit")
}

func madeUpSession(name string) *http.Cookie {
	return &http.Cookie{Name: name, Value: "made-up-session", Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode}
}

func TestAuthEvents_SigningOutIsRecordedOnlyWhenASessionEnded(t *testing.T) {
	t.Parallel()
	srv, sink, _, cookie := authEventServer(t)

	require.Equal(t, http.StatusNoContent, authStatus(t, http.MethodPost, srv+"/api/v1/auth/logout", "", nil))
	require.Equal(t, http.StatusNoContent,
		authStatus(t, http.MethodPost, srv+"/api/v1/auth/logout", "", madeUpSession(cookie.Name)))
	require.Equal(t, http.StatusNoContent, authStatus(t, http.MethodPost, srv+"/api/v1/auth/logout", "", cookie))

	e := waitAuth(t, sink, "sign_out", 1)[0]
	assert.Equal(t, "done", e.Code)
	assert.NotEqual(t, "anonymous", e.Actor)
	assert.NotContains(t, fmt.Sprintf("%+v", sink.events()), cookie.Value)
}

func TestAuthEvents_CreatingAndRevokingATokenIsRecordedWithoutTheToken(t *testing.T) {
	t.Parallel()
	srv, sink, _, cookie := authEventServer(t)
	expires := time.Now().Add(time.Hour).UTC().Format(time.RFC3339)

	resp := doJSON(t, http.MethodPost, srv+"/api/v1/tokens", `{"label":"private-label","expiresAt":"`+expires+`"}`, cookie)
	var made struct{ ID, Token string }
	require.NoError(t, readJSON(resp, &made))
	_ = resp.Body.Close()
	require.NotEmpty(t, made.Token)
	require.Equal(t, http.StatusNoContent, authStatus(t, http.MethodDelete, srv+"/api/v1/tokens/"+made.ID, "", cookie))

	assert.Equal(t, "done", waitAuth(t, sink, "token_create", 1)[0].Code)
	assert.Equal(t, "done", waitAuth(t, sink, "token_revoke", 1)[0].Code)
	everything := fmt.Sprintf("%+v", sink.events())
	for _, secret := range []string{made.Token, made.ID, "private-label", cookie.Value} {
		assert.NotContains(t, everything, secret)
	}
}

func TestAuthEvents_RemovingTheLastPasskeyIsRecordedAsRefused(t *testing.T) {
	t.Parallel()
	srv, sink, _, cookie := authEventServer(t)
	resp := doJSON(t, http.MethodGet, srv+"/api/v1/auth/credentials", "", cookie)
	var creds []struct{ ID string }
	require.NoError(t, readJSON(resp, &creds))
	_ = resp.Body.Close()
	require.Len(t, creds, 1)

	require.Equal(t, http.StatusBadRequest, authStatus(t, http.MethodDelete, srv+"/api/v1/auth/credentials/"+creds[0].ID, "", cookie))

	e := waitAuth(t, sink, "passkey_remove", 1)[0]
	assert.Equal(t, "refused", e.Code)
	assert.NotEqual(t, "anonymous", e.Actor)
	assert.NotContains(t, fmt.Sprintf("%+v", e), creds[0].ID)
}

func TestAuthEvents_AForgeSignInIsRecordedByProviderAndOutcome(t *testing.T) {
	t.Parallel()
	sink := &eventSink{}
	c := newGHConnFixture(t, true, func(d *api.Deps) { d.ServerEvents = sink })
	c.connect(t)
	optIn(t, c.store, "github")

	assert.Equal(t, "done", waitAuth(t, sink, "connect", 1)[0].Code)

	flow := beginGitHubLogin(t, c, `{}`)
	require.Equal(t, http.StatusSeeOther, flow.finish(t).StatusCode)

	done := waitAuth(t, sink, "forge_sign_in", 1)[0]
	assert.Equal(t, "done", done.Code)
	assert.Equal(t, "github", done.Attrs["provider"])
	assert.NotEqual(t, "anonymous", done.Actor)

	refused := beginGitHubLogin(t, c, `{}`)
	refused.returnFromGitHub(t, "error=attacker-words&state="+url.QueryEscape(refused.state), refused.browser)

	e := waitAuth(t, sink, "forge_sign_in", 2)[1]
	assert.Equal(t, "access_denied", e.Code)
	assert.Equal(t, serverevent.SeverityWarn, e.Severity)
	assert.Equal(t, "anonymous", e.Actor)
	everything := fmt.Sprintf("%+v", sink.events())
	for _, secret := range []string{"attacker-words", flow.state, refused.state, "good-code", refused.browser.Value} {
		assert.NotContains(t, everything, secret)
	}
}

func TestAuthEvents_BeginningASignInWithAMadeUpForgeKeepsNoneOfIt(t *testing.T) {
	t.Parallel()
	srv, sink, _, _ := authEventServer(t)

	require.Equal(t, http.StatusNotFound,
		authStatus(t, http.MethodPost, srv+"/api/v1/auth/oauth/attacker-forge/begin", "{}", nil))

	e := waitAuth(t, sink, "forge_sign_in_begin", 1)[0]
	assert.Equal(t, "refused", e.Code)
	assert.Equal(t, "unknown", e.Attrs["provider"])
	assert.NotContains(t, strings.ToLower(fmt.Sprintf("%+v", sink.events())), "attacker-forge")
}

func TestAuthEvents_SavingAGitHubAppThatIsRefusedIsRecordedWithoutItsSecrets(t *testing.T) {
	t.Parallel()
	srv, sink, _, cookie := authEventServer(t)

	status := authStatus(t, http.MethodPut, srv+"/api/v1/connections/github/app",
		`{"appId":1,"clientId":"Iv1.made","clientSecret":"MADE-CLIENT-SECRET","privateKey":"MADE-PRIVATE-KEY"}`, cookie)
	require.GreaterOrEqual(t, status, http.StatusBadRequest)

	e := waitAuth(t, sink, "app_save", 1)[0]
	assert.Contains(t, []string{"refused", "error"}, e.Code)
	everything := fmt.Sprintf("%+v", sink.events())
	for _, secret := range []string{"Iv1.made", "MADE-CLIENT-SECRET", "MADE-PRIVATE-KEY"} {
		assert.NotContains(t, everything, secret)
	}
}

func TestAuthEvents_TheReadFiltersToThem(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t,
		forgeEvent("github", serverevent.SeverityInfo),
		serverevent.Event{Type: serverevent.TypeAuth, Severity: serverevent.SeverityInfo, Subject: "register", Code: "done"},
	)

	assert.Equal(t, []string{"register"}, readEventLog(t, srv, cookie, "?type=auth").subjects())
}

func TestAuthEvents_AnInstallationListThatFailsIsRecordedOnceAWindow(t *testing.T) {
	t.Parallel()
	sink := &eventSink{}
	c := newGHConnFixture(t, true, func(d *api.Deps) { d.ServerEvents = sink })
	c.gh.lists(0, ghInstallation(200, "acme-org"))
	c.signIn(t, "setup")
	c.gh.lists(http.StatusForbidden)

	c.setupInstallations(t)
	c.setupInstallations(t)

	e := waitAuth(t, sink, "installations", 1)[0]
	assert.Equal(t, "list_failed", e.Code)
	assert.NotEqual(t, "anonymous", e.Actor)
	assert.NotContains(t, fmt.Sprintf("%+v", e), "acme-org")
}

func appCreatedButNotApplied(t *testing.T) *eventSink {
	t.Helper()
	sink := &eventSink{}
	f := newManifestFixture(t, boardOrigin, func(d *api.Deps) {
		d.ServerEvents = sink
		d.DisconnectTimeout = time.Nanosecond // the source rebuild fails
	})
	state := stateOf(t, f.start(t, `{"webhook":true,"returnTo":"settings"}`).PostURL)

	f.created(t, f.cookie, "code=c&state="+state) //nolint:bodyclose // the helper closes the body in t.Cleanup

	return sink
}

func TestAuthEvents_AnAppCreatedButNotAppliedIsRecordedAsApplyFailed(t *testing.T) {
	t.Parallel()
	sink := appCreatedButNotApplied(t)

	require.Eventually(t, func() bool { return len(sink.authEvents("app_manifest")) > 0 },
		pollBudget, 10*time.Millisecond, "events: %v", sink.events())
	codes := []string{}
	for _, e := range sink.authEvents("app_manifest") {
		codes = append(codes, e.Code)
	}

	assert.Equal(t, []string{"apply_failed"}, codes)
}
