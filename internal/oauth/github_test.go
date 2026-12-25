package oauth_test

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"net/url"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const (
	ghRedirect = "https://dash.example.com/api/v1/connections/github/callback"
	ghAvatar   = "https://avatars.githubusercontent.com/u/1001?v=4"
)

// ghTokens is a fake token store for the "github" row.
type ghTokens struct {
	mu       sync.Mutex
	instance string
	token    *oauth2.Token
	rejected bool
	// accountID is the id recorded with the link, 0 when none.
	accountID int64
	// avatar is the address recorded with the link, "" when none.
	avatar string
	// recordCalls counts RecordOAuthAccount calls, whatever they did.
	recordCalls int
}

func (m *ghTokens) SaveOAuthAccount(_ context.Context, _, instance string, id int64, avatar string, t *oauth2.Token) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.instance, m.token, m.rejected, m.accountID, m.avatar = instance, t, false, id, avatar

	return nil
}

func (m *ghTokens) LinkedAccount(_ context.Context, _ string) (string, int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.token == nil {
		return "", 0, settings.ErrNotFound
	}

	return m.instance, m.accountID, nil
}

func (m *ghTokens) RecordOAuthAccount(_ context.Context, _, instance string, id int64, avatar string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.recordCalls++
	if m.token != nil && m.instance == instance {
		if m.accountID == 0 {
			m.accountID = id
		}
		if m.avatar == "" && m.accountID == id {
			m.avatar = avatar
		}
	}

	return nil
}

func (m *ghTokens) recordAttempts() int {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.recordCalls
}

func (m *ghTokens) recordedID() int64 {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.accountID
}

func (m *ghTokens) LinkedAvatar(_ context.Context, _ string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.token == nil {
		return "", settings.ErrNotFound
	}

	return m.avatar, nil
}

func (m *ghTokens) recordedAvatar() string {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.avatar
}

func (m *ghTokens) MarkOAuthNeedsSignIn(_ context.Context, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.rejected = true

	return nil
}

func (m *ghTokens) needsSignIn() bool {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.rejected
}

func (m *ghTokens) SaveOAuthToken(_ context.Context, forge, instance string, t *oauth2.Token) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if forge != "github" {
		panic("wrong forge " + forge)
	}
	m.instance, m.token, m.rejected = instance, t, false

	return nil
}

func (m *ghTokens) OAuthToken(_ context.Context, _ string) (string, *oauth2.Token, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.token == nil {
		return "", nil, settings.ErrNotFound
	}

	return m.instance, m.token, nil
}

func (m *ghTokens) DeleteOAuthToken(_ context.Context, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.token = nil

	return nil
}

func (m *ghTokens) current() *oauth2.Token {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.token
}

// fakeGitHub serves the token endpoint and GET /user the way GitHub does for a
// GitHub App: the PKCE verifier must hash to the challenge, an expiring token
// comes with a refresh token that works once, and a refusal is a 200 with an
// error body for the authorization code grant.
type fakeGitHub struct {
	server *httptest.Server
	mux    *http.ServeMux
	down   atomic.Bool            // set by hangUp
	raw    atomic.Pointer[string] // set by answerRaw
	// tokenReply is set by answerToken.
	tokenReply atomic.Pointer[func(http.ResponseWriter)]

	mu        sync.Mutex
	challenge string
	refreshes int
	valid     string
	access    string
	userFails bool
	// noUserID makes /user answer with a login and no id.
	noUserID  bool
	userCalls int
	// userGate, when set, holds every GET /user until it is closed.
	// userEntered is closed when the first one arrives.
	userGate    chan struct{}
	userEntered chan struct{}

	// grants records each DELETE /applications/{id}/grant: who asked, with
	// what body, and whether the dashboard still held the pair at that moment.
	grants      []grantCall
	grantStatus int
	holds       func() bool

	// refreshFail answers that many refresh calls with a 500 and spends nothing.
	refreshFail int
	// rejectWith200 answers a refresh with a stale token the way GitHub does:
	// status 200 and an error body.
	rejectWith200 bool
	// gate, when set, holds every refresh call at the token endpoint until it
	// is closed. entered is closed when the first one arrives.
	gate    chan struct{}
	entered chan struct{}
}

type grantCall struct {
	path, user, secret, token string
	stillStored               bool
}

func newFakeGitHub(t *testing.T) *fakeGitHub {
	t.Helper()

	f := &fakeGitHub{valid: "ghr-1", access: "ghu-1"}
	mux := http.NewServeMux()
	f.mux = mux
	mux.HandleFunc("/login/oauth/access_token", f.token)
	mux.HandleFunc("/user", f.user)
	mux.HandleFunc("/applications/", f.grant)
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if f.down.Load() {
			// Read first, so the client sees a close and not a reset.
			_, _ = io.Copy(io.Discard, r.Body)
			panic(http.ErrAbortHandler)
		}
		if raw := f.raw.Load(); raw != nil {
			// Read first, so closing doesn't reset the connection.
			_, _ = io.Copy(io.Discard, r.Body)
			writeRaw(w, *raw)

			return
		}
		if reply := f.tokenReply.Load(); reply != nil && r.URL.Path == "/login/oauth/access_token" {
			(*reply)(w)

			return
		}
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(f.server.Close)

	return f
}

// answerToken makes the token endpoint answer every request with reply.
func (f *fakeGitHub) answerToken(reply func(http.ResponseWriter)) { f.tokenReply.Store(&reply) }

// hangUp makes the fake drop every request unanswered, as an unreachable GitHub
// would. It keeps the port: a closed server's port can be taken by a parallel
// test's server, which would then answer (#5129).
func (f *fakeGitHub) hangUp() { f.down.Store(true) }

// answerRaw makes the fake answer every request with exactly these bytes.
func (f *fakeGitHub) answerRaw(answer string) { f.raw.Store(&answer) }

// writeRaw takes the connection over and answers with exactly these bytes.
func writeRaw(w http.ResponseWriter, answer string) {
	conn, buf, err := http.NewResponseController(w).Hijack()
	if err != nil {
		panic(err)
	}
	defer func() { _ = conn.Close() }()
	_, _ = buf.WriteString(answer)
	_ = buf.Flush()
}

func (f *fakeGitHub) grant(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()

	user, secret, _ := r.BasicAuth()
	var body struct {
		AccessToken string `json:"access_token"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	call := grantCall{path: r.Method + " " + r.URL.Path, user: user, secret: secret, token: body.AccessToken}
	if f.holds != nil {
		call.stillStored = f.holds()
	}
	f.grants = append(f.grants, call)

	status := f.grantStatus
	if status == 0 {
		status = http.StatusNoContent
	}
	w.WriteHeader(status)
}

func (f *fakeGitHub) grantCalls() []grantCall {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]grantCall(nil), f.grants...)
}

func (f *fakeGitHub) urls() oauth.GitHubURLs {
	return oauth.GitHubURLs{Web: f.server.URL, API: f.server.URL}
}

func (f *fakeGitHub) token(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	gate, entered := f.gate, f.entered
	f.mu.Unlock()
	if gate != nil && r.PostFormValue("grant_type") == "refresh_token" {
		select {
		case <-entered:
		default:
			close(entered)
		}
		<-gate
	}

	f.mu.Lock()
	defer f.mu.Unlock()

	_ = r.ParseForm()
	form := r.PostForm
	deny := func() {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"error":             "bad_verification_code",
			"error_description": "denied: " + form.Get("code") + " " + form.Get("client_secret") + " " + form.Get("refresh_token"),
		})
	}

	switch form.Get("grant_type") {
	case "authorization_code":
		sum := sha256.Sum256([]byte(form.Get("code_verifier")))
		if form.Get("code") != "good-code" || form.Get("redirect_uri") != ghRedirect ||
			form.Get("client_id") != "gh-id" || form.Get("client_secret") != "gh-secret" ||
			base64.RawURLEncoding.EncodeToString(sum[:]) != f.challenge {
			deny()

			return
		}
	case "refresh_token":
		if f.refreshFail > 0 {
			f.refreshFail--
			w.WriteHeader(http.StatusInternalServerError)

			return
		}
		if form.Get("refresh_token") != f.valid && f.rejectWith200 {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "bad_refresh_token", "error_description": "The refresh token passed is incorrect or expired."})

			return
		}
		if form.Get("refresh_token") != f.valid {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]string{
				"error":             "bad_refresh_token",
				"error_description": "denied: " + form.Get("refresh_token") + " " + form.Get("client_secret"),
			})

			return
		}
		f.refreshes++
		f.valid = "ghr-" + strconv.Itoa(f.refreshes+1)
		f.access = "ghu-" + strconv.Itoa(f.refreshes+1)
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"access_token": f.access, "refresh_token": f.valid, "token_type": "bearer",
		"expires_in": 28800, "refresh_token_expires_in": 15811200,
	})
}

func (f *fakeGitHub) user(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.userCalls++
	gate, entered := f.userGate, f.userEntered
	f.mu.Unlock()
	if gate != nil {
		select {
		case <-entered:
		default:
			close(entered)
		}
		<-gate
	}

	f.mu.Lock()
	defer f.mu.Unlock()

	if f.userFails || r.Header.Get("Authorization") != "Bearer "+f.access {
		http.Error(w, "no", http.StatusUnauthorized)

		return
	}
	if f.noUserID {
		_ = json.NewEncoder(w).Encode(map[string]any{"login": "x"})

		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"login": "octocat", "id": 1001, "avatar_url": ghAvatar})
}

func (f *fakeGitHub) setChallenge(c string) {
	f.mu.Lock()
	f.challenge = c
	f.mu.Unlock()
}

func (f *fakeGitHub) refreshCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.refreshes
}

func newGitHubConn(t *testing.T, gh *fakeGitHub, store *ghTokens) *oauth.GitHub {
	t.Helper()

	return oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghRedirect, store, gh.urls())
}

func ghBegin(t *testing.T, conn *oauth.GitHub, gh *fakeGitHub) url.Values {
	t.Helper()

	u, err := url.Parse(conn.Begin(oauth.ReturnSetup))
	require.NoError(t, err)
	gh.setChallenge(u.Query().Get("code_challenge"))

	return u.Query()
}

func TestGitHub_Begin_SendsTheBrowserToGitHubWithPKCEStateAndTheExactRedirect(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn := newGitHubConn(t, gh, &ghTokens{})
	u, err := url.Parse(conn.Begin(oauth.ReturnSetup))
	require.NoError(t, err)

	assert.Equal(t, gh.server.URL+"/login/oauth/authorize", u.Scheme+"://"+u.Host+u.Path)
	q := u.Query()
	assert.Equal(t, "gh-id", q.Get("client_id"))
	assert.Equal(t, ghRedirect, q.Get("redirect_uri"))
	assert.Equal(t, "S256", q.Get("code_challenge_method"))
	assert.NotEmpty(t, q.Get("code_challenge"))
	assert.NotEmpty(t, q.Get("state"))
	assert.Empty(t, q.Get("scope"), "a GitHub App's user token takes its limits from the App, not a scope")
	assert.NotContains(t, u.String(), "gh-secret")
}

func TestGitHub_Finish_StoresThePairSealedToGitHubAndNamesTheAccount(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{}
	conn := newGitHubConn(t, gh, store)
	q := ghBegin(t, conn, gh)

	login, err := conn.Finish(t.Context(), q.Get("state"), "good-code")

	require.NoError(t, err)
	assert.Equal(t, "octocat", login)
	assert.Equal(t, "ghu-1", store.current().AccessToken)
	assert.Equal(t, "ghr-1", store.current().RefreshToken)
	assert.Equal(t, gh.server.URL, store.instance)
	assert.False(t, store.current().Expiry.IsZero(), "GitHub's user tokens expire")
}

func TestGitHub_Finish_StoresNothingWhenTheCallbackCannotBeTrusted(t *testing.T) {
	t.Parallel()

	tests := map[string]func(state string) (string, string){
		"an unknown state": func(string) (string, string) { return "forged", "good-code" },
		"a refused code":   func(state string) (string, string) { return state, "wrong-code" },
	}
	for name, args := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			gh := newFakeGitHub(t)
			store := &ghTokens{}
			conn := newGitHubConn(t, gh, store)
			state, code := args(ghBegin(t, conn, gh).Get("state"))

			_, err := conn.Finish(t.Context(), state, code)

			require.Error(t, err)
			assert.Nil(t, store.current())
			assert.NotContains(t, err.Error(), "good-code")
			assert.NotContains(t, err.Error(), "gh-secret")
		})
	}
}

func TestGitHub_Finish_AStateWorksOnce(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn := newGitHubConn(t, gh, &ghTokens{})
	state := ghBegin(t, conn, gh).Get("state")

	_, err := conn.Finish(t.Context(), state, "good-code")
	require.NoError(t, err)
	_, err = conn.Finish(t.Context(), state, "good-code")

	require.ErrorIs(t, err, oauth.ErrInvalidState)
}

func TestGitHub_Finish_StoresNothingWhenTheAccountCannotBeRead(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.userFails = true
	store := &ghTokens{}
	conn := newGitHubConn(t, gh, store)
	q := ghBegin(t, conn, gh)

	_, err := conn.Finish(t.Context(), q.Get("state"), "good-code")

	require.ErrorIs(t, err, oauth.ErrAccount)
	assert.Nil(t, store.current())
}

func TestGitHub_Bearer_NotConnectedIsNotOK(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn := newGitHubConn(t, gh, &ghTokens{})

	_, ok := conn.Bearer(t.Context())

	assert.False(t, ok)
}

func TestGitHub_Bearer_AnExpiredTokenRefreshesOnceAndTheRotatedPairIsSavedBeforeUse(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{instance: gh.server.URL, token: &oauth2.Token{
		AccessToken: "ghu-1", RefreshToken: "ghr-1", Expiry: time.Now().Add(-time.Minute),
	}}
	conn := newGitHubConn(t, gh, store)
	bearer, ok := conn.Bearer(t.Context())
	require.True(t, ok)

	var wg sync.WaitGroup
	got := make([]string, 8)
	for i := range got {
		wg.Go(func() {
			tok, err := bearer()
			assert.NoError(t, err)
			got[i] = tok
		})
	}
	wg.Wait()

	assert.Equal(t, 1, gh.refreshCount(), "GitHub voids the old refresh token, so it is spent once")
	assert.Equal(t, "ghr-2", store.current().RefreshToken)
	for _, tok := range got {
		assert.Equal(t, "ghu-2", tok)
	}
}

func TestGitHub_Bearer_ASecondCallerSharesTheSourceSoARefreshTokenIsNeverSpentTwice(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{instance: gh.server.URL, token: &oauth2.Token{
		AccessToken: "ghu-1", RefreshToken: "ghr-1", Expiry: time.Now().Add(-time.Minute),
	}}
	conn := newGitHubConn(t, gh, store)

	first, _ := conn.Bearer(t.Context())
	_, err := first()
	require.NoError(t, err)
	second, ok := conn.Bearer(t.Context())
	require.True(t, ok)
	_, err = second()
	require.NoError(t, err)

	assert.Equal(t, 1, gh.refreshCount())
}

func TestGitHub_Bearer_RefusesAPairGrantedByAnotherHost(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{instance: "https://evil.example.com", token: &oauth2.Token{
		AccessToken: "ghu-1", RefreshToken: "ghr-1", Expiry: time.Now().Add(-time.Minute),
	}}
	conn := newGitHubConn(t, gh, store)

	_, ok := conn.Bearer(t.Context())

	assert.False(t, ok, "neither the token nor the client secret goes to a host that didn't grant it")
	assert.Zero(t, gh.refreshCount())
}

func TestGitHub_Bearer_AValidTokenIsNotHandedOutAfterDisconnect(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{instance: gh.server.URL, token: &oauth2.Token{
		AccessToken: "ghu-1", RefreshToken: "ghr-1", Expiry: time.Now().Add(time.Hour),
	}}
	conn := newGitHubConn(t, gh, store)
	bearer, ok := conn.Bearer(t.Context())
	require.True(t, ok)
	tok, err := bearer()
	require.NoError(t, err)
	require.Equal(t, "ghu-1", tok)

	require.NoError(t, conn.Disconnect(t.Context()))
	tok, err = bearer()

	require.Error(t, err)
	assert.Empty(t, tok, "a request after Disconnect gets no token")
}

func TestGitHub_Disconnect_DeletesThePairAndForgetsTheLink(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, store := linkedGitHub(t, gh, time.Now().Add(time.Hour))

	require.NoError(t, conn.Disconnect(t.Context()))

	assert.Nil(t, store.current())
	_, ok := conn.Bearer(t.Context())
	assert.False(t, ok)
}

func linkedGitHub(t *testing.T, gh *fakeGitHub, expiry time.Time) (*oauth.GitHub, *ghTokens) {
	t.Helper()

	store := &ghTokens{instance: gh.server.URL, token: &oauth2.Token{
		AccessToken: "ghu-1", RefreshToken: "ghr-1", Expiry: expiry,
	}}
	gh.holds = func() bool { return store.current() != nil }

	return newGitHubConn(t, gh, store), store
}

func TestGitHub_Disconnect_RevokesTheGrantOnceBeforeDeletingThePair(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, store := linkedGitHub(t, gh, time.Now().Add(time.Hour))

	require.NoError(t, conn.Disconnect(t.Context()))

	calls := gh.grantCalls()
	require.Len(t, calls, 1)
	assert.Equal(t, grantCall{
		path: "DELETE /applications/gh-id/grant", user: "gh-id", secret: "gh-secret",
		token: "ghu-1", stillStored: true,
	}, calls[0])
	assert.Nil(t, store.current())
}

// httptest.Server.Close() calls CloseIdleConnections on
// http.DefaultTransport. A 204 goes back into the idle pool before the caller
// has it, so on a shared transport another test's cleanup loses the answer.
func TestGitHub_Disconnect_ClosingTheDefaultTransportDoesNotLoseTheRevocation(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, store := linkedGitHub(t, gh, time.Now().Add(time.Hour))
	returned := make(chan struct{})
	// What PutIdleConn was told, once per call.
	pooled := make(chan error, 1)
	ctx := httptrace.WithClientTrace(t.Context(), &httptrace.ClientTrace{
		// Runs between the connection going idle and the answer being handed
		// over. A lost answer lets Disconnect return and ends the wait early.
		PutIdleConn: func(err error) {
			pooled <- err
			http.DefaultTransport.(*http.Transport).CloseIdleConnections()
			select {
			case <-returned:
			case <-time.After(time.Second):
			}
		},
	})

	err := conn.DisconnectWith(ctx, func(ctx context.Context) error {
		close(returned)

		return store.DeleteOAuthToken(ctx, "github")
	})

	require.NoError(t, err)
	assert.Len(t, gh.grantCalls(), 1)
	// Without this the test would pass having closed nothing.
	require.Len(t, pooled, 1, "the connection never went idle")
	require.NoError(t, <-pooled)
}

func TestGitHub_Disconnect_SaysWhyTheRevocationFailed(t *testing.T) {
	t.Parallel()

	expired, cancel := context.WithDeadline(context.Background(), time.Unix(0, 0))
	t.Cleanup(cancel)

	tests := map[string]struct {
		ctx    context.Context //nolint:containedctx // the case under test is the context.
		expiry time.Duration
		breaks func(*fakeGitHub)
		want   string
	}{
		"a refusal": {
			breaks: func(gh *fakeGitHub) { gh.grantStatus = http.StatusBadGateway },
			want:   "status 502",
		},
		"no answer": {
			breaks: (*fakeGitHub).hangUp,
			want:   "connection closed before an answer",
		},
		"out of time": {ctx: expired, want: "timed out"},
		// A proxy or a hostile host can echo what it was sent in a broken
		// answer, and Go's error quotes it.
		"a broken answer": {
			breaks: func(gh *fakeGitHub) { gh.answerRaw("HTTP/1.1 ghu-1.gh-secret\r\n\r\n") },
			want:   "malformed answer",
		},
		"a refused refresh": {
			expiry: -time.Minute,
			breaks: func(gh *fakeGitHub) { gh.refreshFail = 1 },
			want:   "no usable token: oauth: refresh token: status",
		},
	}

	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			gh := newFakeGitHub(t)
			conn, _ := linkedGitHub(t, gh, time.Now().Add(cmp.Or(tc.expiry, time.Hour)))
			if tc.breaks != nil {
				tc.breaks(gh)
			}

			err := conn.Disconnect(cmp.Or(tc.ctx, t.Context()))

			require.ErrorIs(t, err, oauth.ErrNotRevoked)
			for _, secret := range []string{"ghu-1", "ghr-1", "gh-secret"} {
				assert.NotContains(t, err.Error(), secret)
			}
			require.ErrorContains(t, err, tc.want)
		})
	}
}

func TestGitHub_Disconnect_RevokesWithAFreshTokenWhenTheStoredOneExpired(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, store := linkedGitHub(t, gh, time.Now().Add(-time.Minute))

	require.NoError(t, conn.Disconnect(t.Context()))

	calls := gh.grantCalls()
	require.Len(t, calls, 1)
	assert.Equal(t, "ghu-2", calls[0].token)
	assert.Nil(t, store.current())
}

func TestGitHub_Disconnect_StillDeletesThePairWhenGitHubRefusesAndSaysSo(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.grantStatus = http.StatusInternalServerError
	conn, store := linkedGitHub(t, gh, time.Now().Add(time.Hour))

	err := conn.Disconnect(t.Context())

	require.ErrorIs(t, err, oauth.ErrNotRevoked)
	assert.NotContains(t, err.Error(), "ghu-1")
	assert.NotContains(t, err.Error(), "gh-secret")
	assert.Len(t, gh.grantCalls(), 1, "no retry")
	assert.Nil(t, store.current())
}

func TestGitHub_Disconnect_StillDeletesThePairWhenGitHubIsUnreachable(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, store := linkedGitHub(t, gh, time.Now().Add(time.Hour))
	gh.hangUp()

	require.ErrorIs(t, conn.Disconnect(t.Context()), oauth.ErrNotRevoked)
	assert.Nil(t, store.current())
}

func TestGitHub_Disconnect_NeverFollowsARedirectOnTheRevokeCall(t *testing.T) {
	t.Parallel()

	var hit bool
	elsewhere := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { hit = true }))
	t.Cleanup(elsewhere.Close)
	gh := newFakeGitHub(t)
	gh.server.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, elsewhere.URL, http.StatusTemporaryRedirect)
	})
	conn, store := linkedGitHub(t, gh, time.Now().Add(time.Hour))

	require.ErrorIs(t, conn.Disconnect(t.Context()), oauth.ErrNotRevoked)
	assert.False(t, hit)
	assert.Nil(t, store.current())
}

func TestGitHub_Disconnect_AnswerOf401Or404IsReportedAsNotRevoked(t *testing.T) {
	t.Parallel()

	// GitHub answers these for a token it no longer knows. The dashboard can't
	// tell that from a refusal, so it says so rather than claim a revocation.
	for _, status := range []int{http.StatusUnauthorized, http.StatusNotFound} {
		t.Run(strconv.Itoa(status), func(t *testing.T) {
			t.Parallel()

			gh := newFakeGitHub(t)
			gh.grantStatus = status
			conn, store := linkedGitHub(t, gh, time.Now().Add(time.Hour))

			require.ErrorIs(t, conn.Disconnect(t.Context()), oauth.ErrNotRevoked)
			assert.Nil(t, store.current())
		})
	}
}

func TestGitHub_Disconnect_ARefreshThatOutlivesItCannotPutThePairBack(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, store := linkedGitHub(t, gh, time.Now().Add(-time.Minute))
	bearer, ok := conn.Bearer(t.Context())
	require.True(t, ok)
	// The revoke's own refresh fails and spends nothing, so the old function
	// is the only one left that could refresh after the disconnect.
	gh.refreshFail = 1

	require.ErrorIs(t, conn.Disconnect(t.Context()), oauth.ErrNotRevoked)
	_, err := bearer()

	require.Error(t, err)
	assert.Zero(t, gh.refreshCount(), "the old function is refused before it can refresh")
	assert.Nil(t, store.current())
	_, ok = conn.Bearer(t.Context())
	assert.False(t, ok)
}

func TestGitHub_Finish_ASlowRefreshCannotOverwriteTheNewLink(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, store := linkedGitHub(t, gh, time.Now().Add(-time.Minute))
	bearer, ok := conn.Bearer(t.Context())
	require.True(t, ok)
	gh.gate, gh.entered = make(chan struct{}), make(chan struct{})

	done := make(chan error, 1)
	go func() { _, err := bearer(); done <- err }()
	<-gh.entered

	q := ghBegin(t, conn, gh)
	_, err := conn.Finish(t.Context(), q.Get("state"), "good-code")
	require.NoError(t, err)
	close(gh.gate)

	require.Error(t, <-done)
	assert.Equal(t, "ghu-1", store.current().AccessToken, "the pair from the new sign-in stands")
}

func TestGitHub_Disconnect_WaitsForARefreshUnderWayAndLeavesNothingStored(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, store := linkedGitHub(t, gh, time.Now().Add(-time.Minute))
	bearer, ok := conn.Bearer(t.Context())
	require.True(t, ok)
	gh.gate, gh.entered = make(chan struct{}), make(chan struct{})

	go func() { _, _ = bearer() }()
	<-gh.entered
	done := make(chan error, 1)
	go func() { done <- conn.Disconnect(t.Context()) }()
	close(gh.gate)

	require.NoError(t, <-done)
	assert.Nil(t, store.current())
}

func TestGitHub_Disconnect_NothingToRevokeWhenNotLinked(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn := newGitHubConn(t, gh, &ghTokens{})

	require.NoError(t, conn.Disconnect(t.Context()))
	assert.Empty(t, gh.grantCalls())
}

func TestGitHub_TokenRequests_NeverFollowARedirect(t *testing.T) {
	t.Parallel()

	hit := false
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		hit = true
	}))
	t.Cleanup(target.Close)
	redirecting := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL+"/steal", http.StatusTemporaryRedirect)
	}))
	t.Cleanup(redirecting.Close)

	conn := oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghRedirect, &ghTokens{},
		oauth.GitHubURLs{Web: redirecting.URL, API: redirecting.URL})
	u, err := url.Parse(conn.Begin(oauth.ReturnSetup))
	require.NoError(t, err)

	_, err = conn.Finish(t.Context(), u.Query().Get("state"), "good-code")

	require.Error(t, err)
	assert.False(t, hit, "the code, verifier and client secret must not follow a redirect")
}

func TestGitHub_Configured_IsFalseWithoutAClient(t *testing.T) {
	t.Parallel()

	var conn *oauth.GitHub

	assert.False(t, conn.Configured())
	assert.False(t, oauth.NewGitHub(t.Context(), "", "", ghRedirect, &ghTokens{}).Configured())
	assert.True(t, oauth.NewGitHub(t.Context(), "a", "b", ghRedirect, &ghTokens{}).Configured())
}

func TestGitHub_Finish_RecordsTheAccountIdWithTheLink(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{}
	conn := newGitHubConn(t, gh, store)
	q := ghBegin(t, conn, gh)

	_, err := conn.Finish(t.Context(), q.Get("state"), "good-code")

	require.NoError(t, err)
	assert.Equal(t, int64(1001), store.recordedID())
	assert.Equal(t, "ghr-1", store.current().RefreshToken, "the token is stored as before")
}

func TestGitHub_Bearer_AFirstRefreshBackfillsTheIdOfALinkWithoutOne(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{instance: gh.server.URL, token: expired("ghu-1", "ghr-1")}
	conn := newGitHubConn(t, gh, store)
	bearer, ok := conn.Bearer(t.Context())
	require.True(t, ok)

	tok, err := bearer()

	require.NoError(t, err)
	assert.Equal(t, "ghu-2", tok)
	assert.Equal(t, int64(1001), store.recordedID())
	assert.Equal(t, "ghr-2", store.current().RefreshToken, "the backfill leaves the rotated pair alone")
}

func TestGitHub_Bearer_AFailedBackfillLeavesTheConnectionWorking(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.userFails = true
	store := &ghTokens{instance: gh.server.URL, token: expired("ghu-1", "ghr-1")}
	conn := newGitHubConn(t, gh, store)
	bearer, ok := conn.Bearer(t.Context())
	require.True(t, ok)

	tok, err := bearer()

	require.NoError(t, err)
	assert.Equal(t, "ghu-2", tok)
	assert.Zero(t, store.recordedID())
	assert.Equal(t, "ghr-2", store.current().RefreshToken, "the refreshed pair is saved all the same")
	assert.False(t, store.needsSignIn())
}

func TestGitHub_Bearer_ABackfillInFlightIsDroppedWhenTheLinkIsEnded(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.userGate, gh.userEntered = make(chan struct{}), make(chan struct{})
	store := &ghTokens{instance: gh.server.URL, token: expired("ghu-1", "ghr-1")}
	conn := newGitHubConn(t, gh, store)
	bearer, ok := conn.Bearer(t.Context())
	require.True(t, ok)

	done := make(chan error, 1)
	go func() { _, err := bearer(); done <- err }()
	<-gh.userEntered

	require.NoError(t, conn.Disconnect(t.Context()))
	close(gh.userGate)
	require.NoError(t, <-done)

	assert.Zero(t, store.recordAttempts(), "an id read for the old link must not be written")
}

func TestGitHub_Finish_RefusesAnAccountWithoutAnId(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.noUserID = true
	store := &ghTokens{}
	conn := newGitHubConn(t, gh, store)
	q := ghBegin(t, conn, gh)

	_, err := conn.Finish(t.Context(), q.Get("state"), "good-code")

	require.ErrorIs(t, err, oauth.ErrAccount)
	assert.Nil(t, store.current())
}

func TestGitHub_Account_ARefusedRefresh_SaysTheSigninExpiredAndStaysAnAccountError(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, _ := linkedGitHub(t, gh, time.Now().Add(-time.Minute))
	gh.valid = "retired"

	_, err := conn.Account(t.Context())

	require.ErrorIs(t, err, oauth.ErrAccount)
	clientErr, ok := errors.AsType[*dashboard.ClientError](err)
	require.True(t, ok, "a refused refresh token says the sign-in no longer works")
	assert.Equal(t, dashboard.ForgeErrorSigninExpired, clientErr.Kind)
}
