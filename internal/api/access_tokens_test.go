package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

//nolint:gosec // G101: a path and a notice, not credentials.
const (
	expiringTokensURL = "/api/v1/expiring-access-tokens"
	tokenTitle        = "org-1: an access token is about to expire"
)

var tokenStart = time.Date(2026, time.March, 10, 9, 0, 0, 0, time.UTC)

// fakeTokens answers GitHub's list of approved tokens by organization.
type fakeTokens struct {
	mu    sync.Mutex
	open  map[string][]dashboard.AccessToken
	err   error
	asked []string
}

func (f *fakeTokens) ReadAccessTokens(_ context.Context, _ int64, _ string, _ int64, org string) ([]dashboard.AccessToken, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, org)

	return f.open[org], f.err
}

// set is what org-1 lists, each token expiring in after from the start.
func (f *fakeTokens) set(err error, tokens ...dashboard.AccessToken) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.open, f.err = map[string][]dashboard.AccessToken{"org-1": tokens}, err
}

func (f *fakeTokens) calls() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.asked...)
}

func expiring(id int64, name string, in time.Duration) dashboard.AccessToken {
	return dashboard.AccessToken{Org: "org-1", ID: id, Name: name, Owner: "demo-user", ExpiresAt: tokenStart.Add(in)}
}

func tokenGrant() api.InstallationGrant {
	return api.InstallationGrant{Permissions: map[string]string{"organization_personal_access_tokens": "read"}, AccountType: "Organization"}
}

type tokenReply struct {
	Tokens []struct {
		Organization string `json:"organization"`
		Name         string `json:"name"`
		Owner        string `json:"owner"`
		Expired      bool   `json:"expired"`
		URL          string `json:"url"`
		HideID       string `json:"hideId"`
		Hidden       bool   `json:"hidden"`
	} `json:"tokens"`
}

func (r tokenReply) names() []string {
	out := []string{}
	for _, t := range r.Tokens {
		out = append(out, t.Name)
	}

	return out
}

type tokenBoard struct {
	url    string
	cookie *http.Cookie
	tokens *fakeTokens
	clock  *runnerClock
	sender *titleSender
	push   *push.Service
	watch  func() *api.WaitingWatch
	// down makes the read of an installation's permissions fail.
	down *atomic.Bool
}

func (b tokenBoard) wait(d time.Duration) {
	b.clock.mu.Lock()
	defer b.clock.mu.Unlock()
	b.clock.now = b.clock.now.Add(d)
}

func (b tokenBoard) read(t *testing.T) tokenReply {
	t.Helper()
	resp := doJSON(t, http.MethodGet, b.url+expiringTokensURL, "", b.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var out tokenReply
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&out))

	return out
}

// newTokenBoard is a board with org-1 granted the permission, org-2 without it
// and a personal account.
func newTokenBoard(t *testing.T, tokens ...dashboard.AccessToken) tokenBoard {
	t.Helper()
	b := tokenBoard{tokens: &fakeTokens{}, clock: &runnerClock{now: tokenStart}, sender: &titleSender{}, down: &atomic.Bool{}}
	b.tokens.set(nil, tokens...)

	person := tokenGrant()
	person.AccountType = "User"
	verifier := grantVerifier{fakeAppVerifier: &fakeAppVerifier{}, grants: map[int64]api.InstallationGrant{
		1: tokenGrant(), 2: {AccountType: "Organization"}, 3: person,
	}, down: b.down}
	var deps api.Deps
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, inUse(verifier), func(d *api.Deps) {
		d.AccessTokens = b.tokens
		d.TokenReads = api.NewTokenReads()
		d.ManifestNow = b.clock.read
		d.Push = push.NewService(d.SettingsStore, b.sender, push.GenerateVAPID)
		deps = *d
	})
	b.url = srv.URL
	b.cookie, _, _ = registerViaRealCeremony(t, srv)
	saveInstallations(t, store, connected(1, "org-1"), connected(2, "org-2"), connected(3, "octocat"))
	b.push = deps.Push
	b.watch = func() *api.WaitingWatch { return api.NewWaitingWatch(deps) }
	require.NoError(t, b.push.Subscribe(t.Context(), push.Subscription{Endpoint: "https://push.example/phone", P256dh: "k1", Auth: "a1"}))

	return b
}

const days = 24 * time.Hour

func TestExpiringAccessTokens_ListsTheOnesOfAGrantedOrganization(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "release-bot", 3*days), expiring(2, "nightly-sync", -days), expiring(3, "far-off", 30*days))

	got := b.read(t)

	assert.Equal(t, []string{"nightly-sync", "release-bot"}, got.names())
	assert.Equal(t, "org-1", got.Tokens[1].Organization)
	assert.Equal(t, "demo-user", got.Tokens[1].Owner)
	assert.True(t, got.Tokens[0].Expired)
	assert.Equal(t, "https://github.com/organizations/org-1/settings/personal-access-tokens/active", got.Tokens[0].URL)
	assert.Equal(t, []string{"org-1"}, b.tokens.calls(), "no permission and a personal account are not asked")
}

func TestExpiringAccessTokens_IsReadAFewTimesADay(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "release-bot", 3*days))
	b.read(t)
	b.wait(time.Hour)
	b.read(t)
	require.Len(t, b.tokens.calls(), 1)

	b.tokens.set(nil, expiring(1, "release-bot", 90*days))
	b.wait(6 * time.Hour)

	assert.Empty(t, b.read(t).names(), "renewed")
}

func TestExpiringAccessTokens_AnExpiredOneGitHubStopsListingStaysAWeek(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "release-bot", days), expiring(2, "removed-early", 5*days))
	b.read(t)

	b.tokens.set(nil)
	b.wait(2 * days)
	got := b.read(t)

	assert.Equal(t, []string{"release-bot"}, got.names())
	assert.True(t, got.Tokens[0].Expired)

	b.wait(7 * days)

	assert.Empty(t, b.read(t).names())
}

func TestExpiringAccessTokens_AFailedReadKeepsWhatWasSeen(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "release-bot", 3*days))
	b.read(t)

	b.tokens.set(errors.New("boom"))
	b.wait(6 * time.Hour)

	assert.Equal(t, []string{"release-bot"}, b.read(t).names())
}

func TestExpiringAccessTokens_CanBeHidden(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "release-bot", 3*days))
	id := b.read(t).Tokens[0].HideID

	resp := doJSON(t, http.MethodPost, b.url+"/api/v1/needs-you/hide",
		`{"items":[{"kind":"expiringToken","forge":"github","fullName":"org-1","id":"`+id+`"}]}`, b.cookie)
	require.NoError(t, resp.Body.Close())
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	assert.True(t, b.read(t).Tokens[0].Hidden)
}

func TestExpiringAccessTokens_AreNotForAnAPIToken(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "release-bot", 3*days))
	token := createAPIToken(t, b.url, b.cookie)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, b.url+expiringTokensURL, nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())

	assert.Equal(t, http.StatusForbidden, resp.StatusCode)
	assert.NotContains(t, string(body), "release-bot")
}

func TestAccessTokenWatch_ToldOncePerTokenAndExpiry(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "release-bot", 8*days))
	watch := b.watch()

	watch.Check(t.Context())
	assert.Empty(t, b.sender.sent(), "eight days ahead")

	b.wait(2 * days)
	watch.Check(t.Context())
	b.wait(days)
	b.watch().Check(t.Context()) // as after a restart
	assert.Equal(t, []string{tokenTitle}, b.sender.sent())

	b.tokens.set(nil, expiring(1, "release-bot", 9*days))
	b.wait(days)
	watch.Check(t.Context())
	assert.Equal(t, []string{tokenTitle, tokenTitle}, b.sender.sent(), "a renewed token starts afresh")
}

func TestAccessTokenWatch_SaysNothingOfOneAlreadyExpiredOrHidden(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "nightly-sync", -days), expiring(2, "release-bot", 3*days))
	hidden := b.read(t).Tokens[1].HideID
	resp := doJSON(t, http.MethodPost, b.url+"/api/v1/needs-you/hide",
		`{"items":[{"kind":"expiringToken","forge":"github","fullName":"org-1","id":"`+hidden+`"}]}`, b.cookie)
	require.NoError(t, resp.Body.Close())

	b.watch().Check(t.Context())

	assert.Empty(t, b.sender.sent())
}

func TestAccessTokenWatch_NothingIsReadWithTheSwitchOff(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "release-bot", 3*days))
	off := push.DefaultPreferences()
	off.AccessTokenExpiring = false
	require.NoError(t, b.push.SetPreferences(t.Context(), off))

	b.watch().Check(t.Context())

	assert.Empty(t, b.tokens.calls())
	assert.Empty(t, b.sender.sent())
}

func TestDashboard_NeedsYouCountsAnExpiringAccessToken(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "deploy", 48*time.Hour))

	// A token running out breaks nothing yet, so it warns: the page is amber.
	waitForNeedsYou(t, b.url, b.cookie, needsYouCount{Total: 1, Unread: []string{}})
}

func TestNeedsYouRefresh_NamesTheAccessTokensItCouldNotRead(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "deploy", 48*time.Hour))
	waitForNeedsYou(t, b.url, b.cookie, needsYouCount{Total: 1, Unread: []string{}})
	b.tokens.set(errors.New("forge down"))
	b.wait(7 * time.Hour)
	refresh := func() needsYouCount {
		resp := doJSON(t, http.MethodPost, b.url+"/api/v1/needs-you/refresh", "", b.cookie)
		require.NoError(t, resp.Body.Close())
		require.Equal(t, http.StatusNoContent, resp.StatusCode)
		got, _ := needsYouOf(fetchDashboard(t, b.url, b.cookie))

		return got
	}

	assert.Equal(t, needsYouCount{Total: 1, Unread: []string{"access-tokens"}}, refresh())

	b.tokens.set(nil, expiring(1, "deploy", 48*time.Hour))

	assert.Equal(t, needsYouCount{Total: 1, Unread: []string{}}, refresh(), "a refresh retries a failed read")
}

func TestNeedsYouRefresh_KeepsAccessTokensWhenThePermissionCannotBeRead(t *testing.T) {
	t.Parallel()
	b := newTokenBoard(t, expiring(1, "deploy", 48*time.Hour))
	waitForNeedsYou(t, b.url, b.cookie, needsYouCount{Total: 1, Unread: []string{}})
	b.down.Store(true)
	b.wait(7 * time.Hour)

	assert.Equal(t, []string{"deploy"}, b.read(t).names())
	got, _ := needsYouOf(fetchDashboard(t, b.url, b.cookie))
	assert.Equal(t, needsYouCount{Total: 1, Unread: []string{"access-tokens"}}, got)
}
