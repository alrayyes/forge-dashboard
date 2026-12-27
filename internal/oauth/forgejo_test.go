package oauth_test

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const (
	testRedirect = "https://dash.example.com/api/v1/connections/forgejo/callback"
	goodCode     = "good-code"
	fjAvatar     = "https://forge.example/avatars/abc"
)

// memoryTokens is a fake token store, one pair.
type memoryTokens struct {
	mu       sync.Mutex
	instance string
	token    *oauth2.Token
	saves    int
	rejected bool
	// accountID is the id recorded with the link, 0 when none.
	accountID int64
	// avatar is the address recorded with the link, "" when none.
	avatar string
	// recordCalls counts RecordOAuthAccount calls, whatever they did.
	recordCalls int
}

func (m *memoryTokens) SaveOAuthAccount(_ context.Context, _, instance string, id int64, avatar string, t *oauth2.Token) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.instance, m.token, m.rejected, m.accountID, m.avatar = instance, t, false, id, avatar

	return nil
}

func (m *memoryTokens) LinkedAccount(_ context.Context, _ string) (string, int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.token == nil {
		return "", 0, settings.ErrNotFound
	}

	return m.instance, m.accountID, nil
}

func (m *memoryTokens) RecordOAuthAccount(_ context.Context, _, instance string, id int64, avatar string) error {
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

func (m *memoryTokens) recordAttempts() int {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.recordCalls
}

func (m *memoryTokens) recordedID() int64 {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.accountID
}

func (m *memoryTokens) LinkedAvatar(_ context.Context, _ string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.token == nil {
		return "", settings.ErrNotFound
	}

	return m.avatar, nil
}

func (m *memoryTokens) recordedAvatar() string {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.avatar
}

func (m *memoryTokens) MarkOAuthNeedsSignIn(_ context.Context, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.rejected = true

	return nil
}

func (m *memoryTokens) needsSignIn() bool {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.rejected
}

func (m *memoryTokens) SaveOAuthToken(_ context.Context, forge, instance string, t *oauth2.Token) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if forge != "forgejo" {
		panic("wrong forge " + forge)
	}
	m.instance, m.token, m.saves, m.rejected = instance, t, m.saves+1, false

	return nil
}

func (m *memoryTokens) OAuthToken(_ context.Context, _ string) (string, *oauth2.Token, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.token == nil {
		return "", nil, settings.ErrNotFound
	}

	return m.instance, m.token, nil
}

func (m *memoryTokens) DeleteOAuthToken(_ context.Context, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.token = nil

	return nil
}

func (m *memoryTokens) current() *oauth2.Token {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.token
}

// fakeForgejo is an instance with the OAuth endpoints and GET /api/v1/user. It
// enforces what a real one does: the redirect URI matches the one registered,
// the PKCE verifier hashes to the challenge, a refresh token works once.
type fakeForgejo struct {
	server *httptest.Server

	mu        sync.Mutex
	challenge string
	refreshes int
	// refuse, when set, answers every refresh itself.
	refuse    func(http.ResponseWriter)
	valid     string // refresh token that still works
	access    string // newest access token
	userCalls int
	userFails bool
	// noUserID makes /user answer with a login and no id.
	noUserID bool
	hits     int
	down     atomic.Bool
	// publicClient, when set, makes the instance expect that client id and no
	// secret, as for a public client the owner registered by hand.
	publicClient string
	// gate, when set, holds every refresh call at the token endpoint until it
	// is closed. entered is closed when the first one arrives.
	gate    chan struct{}
	entered chan struct{}
	// userGate, when set, holds GET /api/v1/user until it is closed.
	// userEntered is closed when the first one arrives.
	userGate    chan struct{}
	userEntered chan struct{}
	// retireOnExchange issues a new pair for every code exchange and retires
	// the earlier refresh token, as Forgejo does by default.
	retireOnExchange bool
	grants           int
}

func newFakeForgejo(t *testing.T) *fakeForgejo {
	t.Helper()

	f := &fakeForgejo{valid: "refresh-1", access: "access-1"}
	mux := http.NewServeMux()
	mux.HandleFunc("/login/oauth/access_token", f.token)
	mux.HandleFunc("/api/v1/user", f.user)
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if f.down.Load() {
			panic(http.ErrAbortHandler)
		}
		f.mu.Lock()
		f.hits++
		f.mu.Unlock()
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(f.server.Close)

	return f
}

// hangUp makes the fake drop every request unanswered, as an unreachable
// instance would. It keeps the port: a closed server's port can be taken by a
// parallel test's server, which would then answer (#8538).
func (f *fakeForgejo) hangUp() { f.down.Store(true) }

func (f *fakeForgejo) token(w http.ResponseWriter, r *http.Request) {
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
		// A proxy or a hostile instance can put anything in the body, including
		// what it was sent. Echo it so a test can tell if it ever leaks on.
		_ = json.NewEncoder(w).Encode(map[string]string{
			"error":             "invalid_grant",
			"error_description": "denied: " + form.Get("code") + " " + form.Get("client_secret") + " " + form.Get("refresh_token") + " " + form.Get("code_verifier"),
		})
	}

	switch form.Get("grant_type") {
	case "authorization_code":
		sum := sha256.Sum256([]byte(form.Get("code_verifier")))
		if form.Get("code") != goodCode ||
			form.Get("redirect_uri") != testRedirect ||
			!f.clientOK(form) ||
			base64.RawURLEncoding.EncodeToString(sum[:]) != f.challenge {
			deny()

			return
		}
		f.grant()
	case "refresh_token":
		if f.refuse != nil {
			f.refuse(w)

			return
		}
		if form.Get("refresh_token") != f.valid || (f.publicClient != "" && !f.clientOK(form)) {
			deny()

			return
		}
		f.refreshes++
		f.valid = "refresh-" + strconv.Itoa(f.refreshes+1)
		f.access = "access-" + strconv.Itoa(f.refreshes+1)
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"access_token": f.access, "refresh_token": f.valid, "token_type": "bearer", "expires_in": 3600,
	})
}

// grant is a code exchange on a forge that retires earlier refresh tokens.
// Callers hold f.mu.
func (f *fakeForgejo) grant() {
	if f.retireOnExchange {
		f.grants++
		f.valid = "refresh-grant-" + strconv.Itoa(f.grants)
		f.access = "access-grant-" + strconv.Itoa(f.grants)
	}
}

func (f *fakeForgejo) clientOK(form url.Values) bool {
	if f.publicClient != "" {
		return form.Get("client_id") == f.publicClient && form.Get("client_secret") == ""
	}

	return form.Get("client_id") == "client-id" && form.Get("client_secret") == ""
}

func (f *fakeForgejo) user(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	gate, entered := f.userGate, f.userEntered
	f.mu.Unlock()
	if gate != nil {
		close(entered)
		<-gate
	}

	f.mu.Lock()
	defer f.mu.Unlock()

	f.userCalls++
	if f.userFails || r.Header.Get("Authorization") != "Bearer "+f.access {
		http.Error(w, "no", http.StatusUnauthorized)

		return
	}
	w.Header().Set("Content-Type", "application/json")
	if f.noUserID {
		_ = json.NewEncoder(w).Encode(map[string]any{"login": "x"})

		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"login": "alice", "id": 2002, "avatar_url": fjAvatar})
}

func (f *fakeForgejo) setChallenge(c string) {
	f.mu.Lock()
	f.challenge = c
	f.mu.Unlock()
}

func (f *fakeForgejo) refreshCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.refreshes
}

func newForgejoConn(t *testing.T, store *memoryTokens) *oauth.Forgejo {
	t.Helper()

	conn := oauth.NewForgejo(t.Context(), testRedirect, store)
	conn.UseClientStore(&memoryClients{id: "client-id"})

	return conn
}

// finish completes a sign-in with a saver that keeps the pair in store, which is
// all these tests look at. What the real saver writes is tested in the API.
func finish(ctx context.Context, conn *oauth.Forgejo, store oauth.TokenStore, state, code string) (instance, account string, err error) {
	instance, account, err = conn.FinishWith(ctx, state, code, func(ctx context.Context, link oauth.Link) error {
		return store.SaveOAuthAccount(ctx, "forgejo", link.Instance, link.AccountID, link.AvatarURL, link.Token)
	})

	return instance, account, wrapFinish(err)
}

// begun starts a flow against forge and returns the query the browser would carry.
func begun(t *testing.T, conn *oauth.Forgejo, forge *fakeForgejo, instance string) url.Values {
	t.Helper()

	raw, err := conn.BeginPublic(t.Context(), instance, "client-id", oauth.ReturnSetup, false)
	require.NoError(t, err)
	u, err := url.Parse(raw)
	require.NoError(t, err)
	forge.setChallenge(u.Query().Get("code_challenge"))

	return u.Query()
}

func TestForgejo_Begin_SendsTheBrowserToTheInstanceWithTheExactRedirectURI(t *testing.T) {
	t.Parallel()

	conn := newForgejoConn(t, &memoryTokens{})
	raw, err := conn.BeginPublic(t.Context(), "https://git.example.com/", "client-id", oauth.ReturnSetup, false)
	require.NoError(t, err)
	u, err := url.Parse(raw)
	require.NoError(t, err)

	assert.Equal(t, "git.example.com", u.Host)
	assert.Equal(t, "/login/oauth/authorize", u.Path)
	assert.Equal(t, testRedirect, u.Query().Get("redirect_uri"))
	assert.Equal(t, "S256", u.Query().Get("code_challenge_method"))
	assert.Equal(t, "client-id", u.Query().Get("client_id"))
	assert.NotContains(t, u.String(), "client_secret")
}

func TestForgejo_FinishWith_StoresTheEncryptedPairsSourceAndNamesTheAccount(t *testing.T) {
	t.Parallel()

	forge, store := newFakeForgejo(t), &memoryTokens{}
	conn := newForgejoConn(t, store)
	q := begun(t, conn, forge, forge.server.URL)

	instance, account, err := finish(t.Context(), conn, store, q.Get("state"), goodCode)

	require.NoError(t, err)
	assert.Equal(t, forge.server.URL, instance)
	assert.Equal(t, "alice", account)
	require.NotNil(t, store.current())
	assert.Equal(t, "access-1", store.current().AccessToken)
	assert.Equal(t, "refresh-1", store.current().RefreshToken)
}

func TestForgejo_FinishWith_StoresNothingWhenTheCallbackCannotBeTrusted(t *testing.T) {
	t.Parallel()

	for name, run := range map[string]func(t *testing.T, conn *oauth.Forgejo, forge *fakeForgejo, store *memoryTokens, state string) error{
		"a state we never issued": func(t *testing.T, conn *oauth.Forgejo, _ *fakeForgejo, store *memoryTokens, _ string) error {
			t.Helper()
			_, _, err := finish(t.Context(), conn, store, "forged-state", goodCode)

			return wrapFinish(err)
		},
		"an empty state": func(t *testing.T, conn *oauth.Forgejo, _ *fakeForgejo, store *memoryTokens, _ string) error {
			t.Helper()
			_, _, err := finish(t.Context(), conn, store, "", goodCode)

			return wrapFinish(err)
		},
		"a verifier that does not match the challenge": func(t *testing.T, conn *oauth.Forgejo, forge *fakeForgejo, store *memoryTokens, state string) error {
			t.Helper()
			forge.setChallenge("a-different-challenge")
			_, _, err := finish(t.Context(), conn, store, state, goodCode)

			return wrapFinish(err)
		},
		"a code the instance refuses": func(t *testing.T, conn *oauth.Forgejo, _ *fakeForgejo, store *memoryTokens, state string) error {
			t.Helper()
			_, _, err := finish(t.Context(), conn, store, state, "stolen-code")

			return wrapFinish(err)
		},
		"an account that cannot be read": func(t *testing.T, conn *oauth.Forgejo, forge *fakeForgejo, store *memoryTokens, state string) error {
			t.Helper()
			forge.mu.Lock()
			forge.userFails = true
			forge.mu.Unlock()
			_, _, err := finish(t.Context(), conn, store, state, goodCode)

			return wrapFinish(err)
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			forge, store := newFakeForgejo(t), &memoryTokens{}
			conn := newForgejoConn(t, store)
			q := begun(t, conn, forge, forge.server.URL)

			require.Error(t, run(t, conn, forge, store, q.Get("state")))
			assert.Nil(t, store.current(), "nothing may be stored")
		})
	}
}

func TestForgejo_FinishWith_AStateWorksOnce(t *testing.T) {
	t.Parallel()

	forge, store := newFakeForgejo(t), &memoryTokens{}
	conn := newForgejoConn(t, store)
	state := begun(t, conn, forge, forge.server.URL).Get("state")

	_, _, err := finish(t.Context(), conn, store, state, goodCode)
	require.NoError(t, err)
	require.NoError(t, store.DeleteOAuthToken(t.Context(), "forgejo"))

	_, _, err = finish(t.Context(), conn, store, state, goodCode)
	require.ErrorIs(t, err, oauth.ErrInvalidState)
	assert.Nil(t, store.current())
}

func TestForgejo_FinishWith_NamesWhyTheAccountReadFailed(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	forge.userFails = true
	store := &memoryTokens{}
	conn := newForgejoConn(t, store)
	q := begun(t, conn, forge, forge.server.URL)

	_, _, err := finish(t.Context(), conn, store, q.Get("state"), goodCode)

	require.ErrorIs(t, err, oauth.ErrAccount)
}

func connected(t *testing.T, conn *oauth.Forgejo, store *memoryTokens, forge *fakeForgejo) {
	t.Helper()

	q := begun(t, conn, forge, forge.server.URL)
	_, _, err := finish(t.Context(), conn, store, q.Get("state"), goodCode)
	require.NoError(t, err)
}

func TestForgejo_Bearer_HandsOutTheStoredAccessToken(t *testing.T) {
	t.Parallel()

	forge, store := newFakeForgejo(t), &memoryTokens{}
	conn := newForgejoConn(t, store)
	connected(t, conn, store, forge)

	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)

	require.True(t, ok)
	tok, err := bearer()
	require.NoError(t, err)
	assert.Equal(t, "access-1", tok)
}

func TestForgejo_Bearer_NotConnectedIsNotOK(t *testing.T) {
	t.Parallel()

	conn := newForgejoConn(t, &memoryTokens{})
	_, ok := conn.Bearer(t.Context(), "https://git.example.com")

	assert.False(t, ok)
}

func TestForgejo_Bearer_AnExpiredTokenRefreshesOnceAndTheRotatedPairIsSaved(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	store := &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{
		AccessToken: "access-1", RefreshToken: "refresh-1", Expiry: time.Now().Add(-time.Minute),
	}}
	conn := newForgejoConn(t, store)
	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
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

	assert.Equal(t, 1, forge.refreshCount(), "one refresh however many callers raced")
	assert.Equal(t, "refresh-2", store.current().RefreshToken, "the rotated refresh token is the one on file")
	for _, tok := range got {
		assert.Equal(t, "access-2", tok)
	}
}

func TestForgejo_Bearer_ASurvivingSourceIsSharedSoOneRefreshTokenIsNeverSpentTwice(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	store := &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{
		AccessToken: "access-1", RefreshToken: "refresh-1", Expiry: time.Now().Add(-time.Minute),
	}}
	conn := newForgejoConn(t, store)

	first, _ := conn.Bearer(t.Context(), forge.server.URL)
	_, err := first()
	require.NoError(t, err)
	// A settings save rebuilds the sources and asks again.
	second, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)
	_, err = second()
	require.NoError(t, err)

	assert.Equal(t, 1, forge.refreshCount())
}

func TestForgejo_Disconnect_DeletesTheTokensAndASlowRefreshCannotPutThemBack(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	store := &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{
		AccessToken: "access-1", RefreshToken: "refresh-1", Expiry: time.Now().Add(-time.Minute),
	}}
	conn := newForgejoConn(t, store)
	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)

	require.NoError(t, conn.Disconnect(t.Context()))
	_, err := bearer() // a request that was already in flight

	require.Error(t, err)
	assert.Nil(t, store.current(), "the refresh must not resurrect the deleted pair")
	_, ok = conn.Bearer(t.Context(), forge.server.URL)
	assert.False(t, ok)
}

func wrapFinish(err error) error {
	if err != nil {
		return fmt.Errorf("finish: %w", err)
	}

	return nil
}

func finishedAgainst(t *testing.T, forge *fakeForgejo, store *memoryTokens) *oauth.Forgejo {
	t.Helper()

	conn := newForgejoConn(t, store)
	state := beginAgainst(t, conn, forge)
	_, _, err := finish(t.Context(), conn, store, state, goodCode)
	require.NoError(t, err)

	return conn
}

// The stored pair belongs to the host that granted it. Asked about another
// address, Bearer says "not linked" and sends nothing to it, not even a refresh
// with the client secret.
func TestForgejo_Bearer_ARefusesAnInstanceThatDidNotGrantTheToken(t *testing.T) {
	t.Parallel()

	granted, other := newFakeForgejo(t), newFakeForgejo(t)
	store := &memoryTokens{}
	conn := finishedAgainst(t, granted, store)
	store.token.Expiry = time.Now().Add(-time.Minute) // a refresh would be needed

	bearer, ok := conn.Bearer(t.Context(), other.server.URL)

	assert.False(t, ok)
	assert.Nil(t, bearer)
	assert.Zero(t, other.refreshCount())
	assert.Zero(t, other.requests(), "nothing at all reaches the other host")
	_, ok = conn.Bearer(t.Context(), granted.server.URL)
	assert.True(t, ok, "the granting host is still served")
}

func TestForgejo_Bearer_TheInstanceIsStoredWithThePair(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	store := &memoryTokens{}
	finishedAgainst(t, forge, store)

	assert.Equal(t, forge.server.URL, store.instance)
}

func TestForgejo_Bearer_ARefreshedPairIsSavedWithItsInstance(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	store := &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{
		AccessToken: "access-1", RefreshToken: "refresh-1", Expiry: time.Now().Add(-time.Minute),
	}}
	conn := newForgejoConn(t, store)
	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)
	_, err := bearer()
	require.NoError(t, err)

	assert.Equal(t, forge.server.URL, store.instance)
}

// Go re-sends a 307 or 308 POST body to the target. The token request's body
// holds the client secret, the code and the verifier.
func TestForgejo_TokenRequests_NeverFollowARedirect(t *testing.T) {
	t.Parallel()

	var (
		mu   sync.Mutex
		seen []string
	)
	target := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		mu.Lock()
		seen = append(seen, r.PostForm.Encode())
		mu.Unlock()
	}))
	t.Cleanup(target.Close)
	redirector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL+"/steal", http.StatusTemporaryRedirect)
	}))
	t.Cleanup(redirector.Close)

	t.Run("requests", func(t *testing.T) {
		t.Run("the code exchange", func(t *testing.T) {
			store := &memoryTokens{}
			conn := newForgejoConn(t, store)
			rawURL, err := conn.BeginPublic(t.Context(), redirector.URL, "client-id", oauth.ReturnSetup, false)
			require.NoError(t, err)
			consent, err := url.Parse(rawURL)
			require.NoError(t, err)
			_, _, err = finish(t.Context(), conn, store, consent.Query().Get("state"), goodCode)

			require.ErrorIs(t, err, oauth.ErrExchange)
		})

		t.Run("a refresh", func(t *testing.T) {
			store := &memoryTokens{instance: redirector.URL, token: &oauth2.Token{
				AccessToken: "a", RefreshToken: "r", Expiry: time.Now().Add(-time.Minute),
			}}
			bearer, ok := newForgejoConn(t, store).Bearer(t.Context(), redirector.URL)
			require.True(t, ok)
			_, err := bearer()

			require.Error(t, err)
		})
	})

	mu.Lock()
	defer mu.Unlock()
	assert.Empty(t, seen, "the redirect target received a request: %v", seen)
}

// An instance, or a proxy in front of it, can put what it was sent into its
// error answer. None of it may reach an error the caller logs or shows.
func TestForgejo_ErrorsFromTheTokenEndpoint_CarryNoSecret(t *testing.T) {
	t.Parallel()

	secrets := []string{"client-secret", "stolen-code", "refresh-1", "refresh-secret-xyz"}

	t.Run("the code exchange", func(t *testing.T) {
		t.Parallel()

		forge := newFakeForgejo(t)
		store := &memoryTokens{}
		conn := newForgejoConn(t, store)
		state := beginAgainst(t, conn, forge)
		_, _, err := finish(t.Context(), conn, store, state, "stolen-code")

		require.ErrorIs(t, err, oauth.ErrExchange)
		for _, secret := range secrets {
			assert.NotContains(t, err.Error(), secret)
		}
		assert.Contains(t, err.Error(), "invalid_grant", "the standard error code is kept")
	})

	t.Run("a refresh", func(t *testing.T) {
		t.Parallel()

		forge := newFakeForgejo(t)
		store := &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{
			AccessToken: "a", RefreshToken: "refresh-secret-xyz", Expiry: time.Now().Add(-time.Minute),
		}}
		bearer, ok := newForgejoConn(t, store).Bearer(t.Context(), forge.server.URL)
		require.True(t, ok)
		_, err := bearer()

		require.Error(t, err)
		for _, secret := range secrets {
			assert.NotContains(t, err.Error(), secret)
		}
	})
}

func (f *fakeForgejo) requests() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.hits
}

func beginAgainst(t *testing.T, conn *oauth.Forgejo, forge *fakeForgejo) string {
	t.Helper()

	return begun(t, conn, forge, forge.server.URL).Get("state")
}

func TestForgejo_FinishWith_RecordsTheAccountIdWithTheLink(t *testing.T) {
	t.Parallel()

	forge, store := newFakeForgejo(t), &memoryTokens{}
	conn := newForgejoConn(t, store)

	connected(t, conn, store, forge)

	assert.Equal(t, int64(2002), store.recordedID())
	assert.Equal(t, "refresh-1", store.current().RefreshToken, "the token is stored as before")
}

func TestForgejo_Bearer_AFirstRefreshBackfillsTheIdOfALinkWithoutOne(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	store := &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{
		AccessToken: "access-1", RefreshToken: "refresh-1", Expiry: time.Now().Add(-time.Minute),
	}}
	conn := newForgejoConn(t, store)
	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)

	tok, err := bearer()

	require.NoError(t, err)
	assert.Equal(t, "access-2", tok)
	assert.Equal(t, int64(2002), store.recordedID())
	assert.Equal(t, "refresh-2", store.current().RefreshToken, "the backfill leaves the rotated pair alone")
}

func TestForgejo_Bearer_AFailedBackfillLeavesTheConnectionWorking(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	forge.userFails = true
	store := &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{
		AccessToken: "access-1", RefreshToken: "refresh-1", Expiry: time.Now().Add(-time.Minute),
	}}
	conn := newForgejoConn(t, store)
	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)

	tok, err := bearer()

	require.NoError(t, err)
	assert.Equal(t, "access-2", tok)
	assert.Zero(t, store.recordedID())
	assert.Equal(t, "refresh-2", store.current().RefreshToken)
	assert.False(t, store.needsSignIn())
}

func TestForgejo_Bearer_ABackfillInFlightIsDroppedWhenTheLinkIsEnded(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	forge.userGate, forge.userEntered = make(chan struct{}), make(chan struct{})
	store := &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{
		AccessToken: "access-1", RefreshToken: "refresh-1", Expiry: time.Now().Add(-time.Minute),
	}}
	conn := newForgejoConn(t, store)
	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)

	done := make(chan error, 1)
	go func() { _, err := bearer(); done <- err }()
	<-forge.userEntered

	require.NoError(t, conn.Disconnect(t.Context()))
	close(forge.userGate)
	require.NoError(t, <-done)

	assert.Zero(t, store.recordAttempts(), "an id read for the old link must not be written")
}

func TestForgejo_FinishWith_RefusesAnAccountWithoutAnId(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	forge.noUserID = true
	store := &memoryTokens{}
	conn := newForgejoConn(t, store)
	q := begun(t, conn, forge, forge.server.URL)

	_, _, err := finish(t.Context(), conn, store, q.Get("state"), goodCode)

	require.ErrorIs(t, err, oauth.ErrAccount)
	assert.Nil(t, store.token)
}
