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

// leakedFrom names which of the secrets appear anywhere in what was recorded.
func leakedFrom(recorded any, secrets ...string) []string {
	everything := fmt.Sprintf("%+v", recorded)
	var found []string
	for _, secret := range secrets {
		if strings.Contains(everything, secret) {
			found = append(found, secret)
		}
	}

	return found
}

func closedRegistrationEvent(t *testing.T) serverevent.Event {
	t.Helper()
	srv, sink, _, _ := authEventServer(t)
	require.Equal(t, http.StatusForbidden, authStatus(t, http.MethodPost, srv+"/api/v1/auth/register/begin", "", nil))

	return waitAuth(t, sink, "register", 2)[1]
}

func TestAuthEvents_ARegistrationOnAClosedServerIsRecordedAsRefused(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "refused", closedRegistrationEvent(t).Code)
}

func TestAuthEvents_ARegistrationOnAClosedServerIsWarnSeverity(t *testing.T) {
	t.Parallel()

	assert.Equal(t, serverevent.SeverityWarn, closedRegistrationEvent(t).Severity)
}

func TestAuthEvents_ARegistrationOnAClosedServerIsAnonymous(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "anonymous", closedRegistrationEvent(t).Actor)
}

func serverFailureEvent(t *testing.T) serverevent.Event {
	t.Helper()
	sink := &eventSink{}
	srv, _, _, _, db, _ := newTestServerWithDatabase(t, noSources, false, 0, func(d *api.Deps) {
		d.ServerEvents = sink
	})
	require.NoError(t, db.Close())
	require.Equal(t, http.StatusInternalServerError,
		authStatus(t, http.MethodPost, srv.URL+"/api/v1/auth/register/begin", "", nil))

	return waitAuth(t, sink, "register", 1)[0]
}

func TestAuthEvents_AServerFailureIsRecordedAsAnError(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "error", serverFailureEvent(t).Code)
}

func TestAuthEvents_AServerFailureIsErrorSeverity(t *testing.T) {
	t.Parallel()

	assert.Equal(t, serverevent.SeverityError, serverFailureEvent(t).Severity)
}

// floodOfFailedSignIns makes twenty failed sign-ins in one window and returns
// the sink, the clock and a way to make one more.
func floodOfFailedSignIns(t *testing.T) (*eventSink, *testClock, func()) {
	t.Helper()
	srv, sink, clock, _ := authEventServer(t)
	attempt := func() {
		require.Equal(t, http.StatusBadRequest,
			authStatus(t, http.MethodPost, srv+"/api/v1/auth/login/finish", `{"id":"made-up-credential"}`, nil))
	}
	for range 20 {
		attempt()
	}
	waitAuth(t, sink, "sign_in", 1)

	return sink, clock, attempt
}

func TestAuthEvents_AFloodOfFailedSignInsIsOneEventAWindow(t *testing.T) {
	t.Parallel()
	sink, _, _ := floodOfFailedSignIns(t)

	assert.Len(t, sink.authEvents("sign_in"), 1)
}

func TestAuthEvents_AFailedSignInIsRecordedAsRefused(t *testing.T) {
	t.Parallel()
	sink, _, _ := floodOfFailedSignIns(t)

	assert.Equal(t, "refused", sink.authEvents("sign_in")[0].Code)
}

func TestAuthEvents_AFailedSignInIsWarnSeverity(t *testing.T) {
	t.Parallel()
	sink, _, _ := floodOfFailedSignIns(t)

	assert.Equal(t, serverevent.SeverityWarn, sink.authEvents("sign_in")[0].Severity)
}

func TestAuthEvents_AFailedSignInIsAnonymous(t *testing.T) {
	t.Parallel()
	sink, _, _ := floodOfFailedSignIns(t)

	assert.Equal(t, "anonymous", sink.authEvents("sign_in")[0].Actor)
}

func TestAuthEvents_TheAuthEventStandsForTheRequest(t *testing.T) {
	t.Parallel()
	sink, _, _ := floodOfFailedSignIns(t)
	var subjects []string
	for _, e := range sink.events() {
		subjects = append(subjects, e.Subject)
	}

	assert.NotContains(t, subjects, "POST /api/v1/auth/login/finish")
}

func TestAuthEvents_AFailedSignInKeepsNoCredential(t *testing.T) {
	t.Parallel()
	sink, _, _ := floodOfFailedSignIns(t)

	assert.Empty(t, leakedFrom(sink.events(), "made-up-credential"))
}

func TestAuthEvents_TheNextWindowCountsWhatWasSuppressed(t *testing.T) {
	t.Parallel()
	sink, clock, attempt := floodOfFailedSignIns(t)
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

// signedOut ends a session with a cookie, after two sign-outs that ended none.
func signedOut(t *testing.T) (*eventSink, *http.Cookie) {
	t.Helper()
	srv, sink, _, cookie := authEventServer(t)
	require.Equal(t, http.StatusNoContent, authStatus(t, http.MethodPost, srv+"/api/v1/auth/logout", "", nil))
	require.Equal(t, http.StatusNoContent,
		authStatus(t, http.MethodPost, srv+"/api/v1/auth/logout", "", madeUpSession(cookie.Name)))
	require.Equal(t, http.StatusNoContent, authStatus(t, http.MethodPost, srv+"/api/v1/auth/logout", "", cookie))
	waitAuth(t, sink, "sign_out", 1)

	return sink, cookie
}

func TestAuthEvents_SigningOutIsRecordedOnlyWhenASessionEnded(t *testing.T) {
	t.Parallel()
	sink, _ := signedOut(t)

	assert.Len(t, sink.authEvents("sign_out"), 1)
}

func TestAuthEvents_SigningOutIsRecordedAsDone(t *testing.T) {
	t.Parallel()
	sink, _ := signedOut(t)

	assert.Equal(t, "done", sink.authEvents("sign_out")[0].Code)
}

func TestAuthEvents_SigningOutIsNotAnonymous(t *testing.T) {
	t.Parallel()
	sink, _ := signedOut(t)

	assert.NotEqual(t, "anonymous", sink.authEvents("sign_out")[0].Actor)
}

func TestAuthEvents_SigningOutKeepsNoSessionCookie(t *testing.T) {
	t.Parallel()
	sink, cookie := signedOut(t)

	assert.Empty(t, leakedFrom(sink.events(), cookie.Value))
}

// tokenCreatedAndRevoked creates a token and revokes it.
func tokenCreatedAndRevoked(t *testing.T) (*eventSink, []string) {
	t.Helper()
	srv, sink, _, cookie := authEventServer(t)
	expires := time.Now().Add(time.Hour).UTC().Format(time.RFC3339)
	resp := doJSON(t, http.MethodPost, srv+"/api/v1/tokens", `{"label":"private-label","expiresAt":"`+expires+`"}`, cookie)
	var made struct{ ID, Token string }
	require.NoError(t, readJSON(resp, &made))
	_ = resp.Body.Close()
	require.NotEmpty(t, made.Token)
	require.Equal(t, http.StatusNoContent, authStatus(t, http.MethodDelete, srv+"/api/v1/tokens/"+made.ID, "", cookie))
	waitAuth(t, sink, "token_create", 1)
	waitAuth(t, sink, "token_revoke", 1)

	return sink, []string{made.Token, made.ID, "private-label", cookie.Value}
}

func TestAuthEvents_CreatingATokenIsRecordedAsDone(t *testing.T) {
	t.Parallel()
	sink, _ := tokenCreatedAndRevoked(t)

	assert.Equal(t, "done", sink.authEvents("token_create")[0].Code)
}

func TestAuthEvents_RevokingATokenIsRecordedAsDone(t *testing.T) {
	t.Parallel()
	sink, _ := tokenCreatedAndRevoked(t)

	assert.Equal(t, "done", sink.authEvents("token_revoke")[0].Code)
}

func TestAuthEvents_CreatingAndRevokingATokenKeepsNoneOfIt(t *testing.T) {
	t.Parallel()
	sink, secrets := tokenCreatedAndRevoked(t)

	assert.Empty(t, leakedFrom(sink.events(), secrets...))
}

// lastPasskeyRemoval tries to remove the only passkey and returns its event
// and id.
func lastPasskeyRemoval(t *testing.T) (serverevent.Event, string) {
	t.Helper()
	srv, sink, _, cookie := authEventServer(t)
	resp := doJSON(t, http.MethodGet, srv+"/api/v1/auth/credentials", "", cookie)
	var creds []struct{ ID string }
	require.NoError(t, readJSON(resp, &creds))
	_ = resp.Body.Close()
	require.Len(t, creds, 1)
	require.Equal(t, http.StatusBadRequest, authStatus(t, http.MethodDelete, srv+"/api/v1/auth/credentials/"+creds[0].ID, "", cookie))

	return waitAuth(t, sink, "passkey_remove", 1)[0], creds[0].ID
}

func TestAuthEvents_RemovingTheLastPasskeyIsRecordedAsRefused(t *testing.T) {
	t.Parallel()
	e, _ := lastPasskeyRemoval(t)

	assert.Equal(t, "refused", e.Code)
}

func TestAuthEvents_RemovingTheLastPasskeyIsNotAnonymous(t *testing.T) {
	t.Parallel()
	e, _ := lastPasskeyRemoval(t)

	assert.NotEqual(t, "anonymous", e.Actor)
}

func TestAuthEvents_RemovingTheLastPasskeyKeepsItsID(t *testing.T) {
	t.Parallel()
	e, id := lastPasskeyRemoval(t)

	assert.Empty(t, leakedFrom(e, id))
}

// forgeSignIns connects GitHub, signs in once and has one sign-in refused.
func forgeSignIns(t *testing.T) (*eventSink, []string) {
	t.Helper()
	sink := &eventSink{}
	c := newGHConnFixture(t, true, func(d *api.Deps) { d.ServerEvents = sink })
	c.connect(t)
	optIn(t, c.store, "github")
	waitAuth(t, sink, "connect", 1)
	flow := beginGitHubLogin(t, c, `{}`)
	require.Equal(t, http.StatusSeeOther, flow.finish(t).StatusCode)
	waitAuth(t, sink, "forge_sign_in", 1)
	refused := beginGitHubLogin(t, c, `{}`)
	refused.returnFromGitHub(t, "error=attacker-words&state="+url.QueryEscape(refused.state), refused.browser)
	waitAuth(t, sink, "forge_sign_in", 2)

	return sink, []string{"attacker-words", flow.state, refused.state, "good-code", refused.browser.Value}
}

func TestAuthEvents_ConnectingAForgeIsRecordedAsDone(t *testing.T) {
	t.Parallel()
	sink, _ := forgeSignIns(t)

	assert.Equal(t, "done", sink.authEvents("connect")[0].Code)
}

func TestAuthEvents_AForgeSignInIsRecordedAsDone(t *testing.T) {
	t.Parallel()
	sink, _ := forgeSignIns(t)

	assert.Equal(t, "done", sink.authEvents("forge_sign_in")[0].Code)
}

func TestAuthEvents_AForgeSignInNamesTheProvider(t *testing.T) {
	t.Parallel()
	sink, _ := forgeSignIns(t)

	assert.Equal(t, "github", sink.authEvents("forge_sign_in")[0].Attrs["provider"])
}

func TestAuthEvents_AForgeSignInIsNotAnonymous(t *testing.T) {
	t.Parallel()
	sink, _ := forgeSignIns(t)

	assert.NotEqual(t, "anonymous", sink.authEvents("forge_sign_in")[0].Actor)
}

func TestAuthEvents_ARefusedForgeSignInIsRecordedAsAccessDenied(t *testing.T) {
	t.Parallel()
	sink, _ := forgeSignIns(t)

	assert.Equal(t, "access_denied", sink.authEvents("forge_sign_in")[1].Code)
}

func TestAuthEvents_ARefusedForgeSignInIsWarnSeverity(t *testing.T) {
	t.Parallel()
	sink, _ := forgeSignIns(t)

	assert.Equal(t, serverevent.SeverityWarn, sink.authEvents("forge_sign_in")[1].Severity)
}

func TestAuthEvents_ARefusedForgeSignInIsAnonymous(t *testing.T) {
	t.Parallel()
	sink, _ := forgeSignIns(t)

	assert.Equal(t, "anonymous", sink.authEvents("forge_sign_in")[1].Actor)
}

func TestAuthEvents_ForgeSignInsKeepNoStateCodeOrCookie(t *testing.T) {
	t.Parallel()
	sink, secrets := forgeSignIns(t)

	assert.Empty(t, leakedFrom(sink.events(), secrets...))
}

func madeUpForgeBegin(t *testing.T) *eventSink {
	t.Helper()
	srv, sink, _, _ := authEventServer(t)
	require.Equal(t, http.StatusNotFound,
		authStatus(t, http.MethodPost, srv+"/api/v1/auth/oauth/attacker-forge/begin", "{}", nil))
	waitAuth(t, sink, "forge_sign_in_begin", 1)

	return sink
}

func TestAuthEvents_BeginningASignInWithAMadeUpForgeIsRefused(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "refused", madeUpForgeBegin(t).authEvents("forge_sign_in_begin")[0].Code)
}

func TestAuthEvents_BeginningASignInWithAMadeUpForgeNamesItUnknown(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "unknown", madeUpForgeBegin(t).authEvents("forge_sign_in_begin")[0].Attrs["provider"])
}

func TestAuthEvents_BeginningASignInWithAMadeUpForgeKeepsNoneOfIt(t *testing.T) {
	t.Parallel()

	assert.Empty(t, leakedFrom(strings.ToLower(fmt.Sprintf("%+v", madeUpForgeBegin(t).events())), "attacker-forge"))
}

func refusedAppSave(t *testing.T) *eventSink {
	t.Helper()
	srv, sink, _, cookie := authEventServer(t)
	status := authStatus(t, http.MethodPut, srv+"/api/v1/connections/github/app",
		`{"appId":1,"clientId":"Iv1.made","clientSecret":"MADE-CLIENT-SECRET","privateKey":"MADE-PRIVATE-KEY"}`, cookie)
	require.GreaterOrEqual(t, status, http.StatusBadRequest)
	waitAuth(t, sink, "app_save", 1)

	return sink
}

func TestAuthEvents_SavingAGitHubAppThatFailsIsRecordedAsAnError(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "error", refusedAppSave(t).authEvents("app_save")[0].Code)
}

func TestAuthEvents_SavingAGitHubAppThatIsRefusedKeepsNoneOfItsSecrets(t *testing.T) {
	t.Parallel()

	assert.Empty(t, leakedFrom(refusedAppSave(t).events(), "Iv1.made", "MADE-CLIENT-SECRET", "MADE-PRIVATE-KEY"))
}

func TestAuthEvents_TheReadFiltersToThem(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t,
		forgeEvent("github", serverevent.SeverityInfo),
		serverevent.Event{Type: serverevent.TypeAuth, Severity: serverevent.SeverityInfo, Subject: "register", Code: "done"},
	)

	assert.Equal(t, []string{"register"}, readEventLog(t, srv, cookie, "?type=auth").subjects())
}

func failedInstallationList(t *testing.T) serverevent.Event {
	t.Helper()
	sink := &eventSink{}
	c := newGHConnFixture(t, true, func(d *api.Deps) { d.ServerEvents = sink })
	c.gh.lists(0, ghInstallation(200, "acme-org"))
	c.signIn(t, "setup")
	c.gh.lists(http.StatusForbidden)
	c.setupInstallations(t)
	c.setupInstallations(t)

	return waitAuth(t, sink, "installations", 1)[0]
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
	waitAuth(t, sink, "installations", 1)

	assert.Len(t, sink.authEvents("installations"), 1)
}

func TestAuthEvents_AnInstallationListThatFailsIsRecordedAsListFailed(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "list_failed", failedInstallationList(t).Code)
}

func TestAuthEvents_AnInstallationListThatFailsIsNotAnonymous(t *testing.T) {
	t.Parallel()

	assert.NotEqual(t, "anonymous", failedInstallationList(t).Actor)
}

func TestAuthEvents_AnInstallationListThatFailsKeepsNoAccountName(t *testing.T) {
	t.Parallel()

	assert.Empty(t, leakedFrom(failedInstallationList(t), "acme-org"))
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
