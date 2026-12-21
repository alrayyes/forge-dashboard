package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeMirrorSource follows one Forgejo repository whose push mirrors are
// scripted: states is what a read says, and a sync swaps in afterSync.
type fakeMirrorSource struct {
	fakeSecretSource

	mu        sync.Mutex
	states    []dashboard.PushMirrorState
	readErr   error
	afterSync []dashboard.PushMirrorState
	syncErr   error
	synced    int
	reads     int
}

func (f *fakeMirrorSource) ReadPushMirrors(context.Context, string, string) ([]dashboard.PushMirrorState, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reads++

	return append([]dashboard.PushMirrorState(nil), f.states...), f.readErr
}

func (f *fakeMirrorSource) SyncPushMirrors(context.Context, string, string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.synced++
	if f.syncErr == nil {
		f.states = f.afterSync
	}

	return f.syncErr
}

var mirrorSyncedAt = time.Date(2026, 12, 20, 6, 0, 0, 0, time.UTC)

func failingMirror() dashboard.PushMirrorState {
	return dashboard.PushMirrorState{Name: "m1", Host: "mirror.example.net", Error: "Authentication failed.", LastUpdate: mirrorSyncedAt}
}

func newMirrorSource(states ...dashboard.PushMirrorState) *fakeMirrorSource {
	src := &fakeMirrorSource{states: states}
	src.forge = dashboard.ForgeForgejo

	return src
}

func fastMirrorSync(d *api.Deps) { d.MirrorSyncWait = 40 * time.Millisecond }

func doMirrors(t *testing.T, method, srvURL, path string, cookie *http.Cookie, token, body string) (int, string, string) {
	t.Helper()
	req, err := http.NewRequest(method, srvURL+path, strings.NewReader(body))
	require.NoError(t, err)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)

	return resp.StatusCode, resp.Header.Get("Cache-Control"), string(raw)
}

type mirrorList struct {
	Mirrors []dashboard.PushMirror `json:"mirrors"`
}

func TestPushMirrors_ASignedInPersonGetsTheFailingOnesAndNothingKeepsThem(t *testing.T) {
	t.Parallel()

	src := newMirrorSource(failingMirror(), dashboard.PushMirrorState{Name: "m2", Host: "ok.example.net"})
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src)

	status, caching, body := doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", cookie, "", "")

	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "no-store", caching)
	var got mirrorList
	require.NoError(t, json.Unmarshal([]byte(body), &got))
	require.Len(t, got.Mirrors, 1)
	assert.Equal(t, "o/r", got.Mirrors[0].Repo)
	assert.Equal(t, "mirror.example.net", got.Mirrors[0].Host)
	assert.Equal(t, "Authentication failed.", got.Mirrors[0].Error)
	assert.Equal(t, 2, got.Mirrors[0].Mirrors)
	assert.WithinDuration(t, time.Now(), got.Mirrors[0].FailingSince, time.Minute)
}

func TestPushMirrors_AFailureIsDatedFromTheFirstTimeItWasSeen(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, newMirrorSource(failingMirror()))
	var first, second mirrorList
	_, _, body := doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", cookie, "", "")
	require.NoError(t, json.Unmarshal([]byte(body), &first))
	time.Sleep(20 * time.Millisecond)
	_, _, body = doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", cookie, "", "")
	require.NoError(t, json.Unmarshal([]byte(body), &second))

	require.Len(t, second.Mirrors, 1)
	assert.True(t, first.Mirrors[0].FailingSince.Equal(second.Mirrors[0].FailingSince))
}

func TestPushMirrors_ARepositoryTheForgeWontListDrawsNothingAndKeepsItsLedger(t *testing.T) {
	t.Parallel()

	src := newMirrorSource()
	src.readErr = dashboard.ErrMirrorsUnavailable
	var store *settings.Store
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src, func(d *api.Deps) { store = d.SettingsStore })
	firstSeen := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	_, err := store.ReconcilePushMirrors(t.Context(), "forgejo", "o/r", []string{"m1"}, firstSeen)
	require.NoError(t, err)

	status, _, body := doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", cookie, "", "")

	require.Equal(t, http.StatusOK, status)
	assert.JSONEq(t, `{"mirrors":[]}`, body)
	since, err := store.ReconcilePushMirrors(t.Context(), "forgejo", "o/r", []string{"m1"}, time.Now())
	require.NoError(t, err)
	assert.True(t, since["m1"].Equal(firstSeen), "a refused read leaves the row alone")
}

func TestPushMirrors_ARefusalIsNotAskedAgainSoon(t *testing.T) {
	t.Parallel()

	src := newMirrorSource()
	src.readErr = dashboard.ErrMirrorsUnavailable
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src)

	for range 3 {
		doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", cookie, "", "")
	}

	assert.Equal(t, 1, src.reads)
}

func TestPushMirrors_AGoodReadIsKeptForAFewMinutesAndSyncingAsksAgain(t *testing.T) {
	t.Parallel()

	src := newMirrorSource(failingMirror())
	src.afterSync = []dashboard.PushMirrorState{{Name: "m1", Host: "mirror.example.net", LastUpdate: mirrorSyncedAt.Add(time.Hour)}}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src, fastMirrorSync)

	for range 3 {
		doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", cookie, "", "")
	}
	assert.Equal(t, 1, src.reads, "three page loads, one read")

	_, _, body := doMirrors(t, http.MethodPost, srvURL, "/api/v1/push-mirrors/sync", cookie, "", `{"forge":"forgejo","fullName":"o/r"}`)
	assert.Contains(t, body, "worksAgain")
	assert.Greater(t, src.reads, 1, "a requested sync reads past what is kept")

	_, _, body = doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", cookie, "", "")
	assert.JSONEq(t, `{"mirrors":[]}`, body, "what the sync read is what the next page load sees")
}

func TestPushMirrors_RefuseAnythingButASession(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, newMirrorSource())
	token := createAPIToken(t, srvURL, cookie)

	status, _, _ := doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", nil, token, "")
	assert.Equal(t, http.StatusForbidden, status, "an API token")
	status, _, _ = doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", nil, "", "")
	assert.Equal(t, http.StatusUnauthorized, status, "nobody")
}

func TestContract_PushMirrors(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, newMirrorSource(failingMirror()))

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/push-mirrors", cookie)

	validateAgainstSpec(t, req, got)
}

func syncMirrors(t *testing.T, src *fakeMirrorSource) map[string]any {
	t.Helper()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src, fastMirrorSync)
	status, _, body := doMirrors(t, http.MethodPost, srvURL, "/api/v1/push-mirrors/sync", cookie, "", `{"forge":"forgejo","fullName":"o/r"}`)
	require.Equal(t, http.StatusOK, status, body)
	var got map[string]any
	require.NoError(t, json.Unmarshal([]byte(body), &got))

	return got
}

func TestSyncPushMirrors_WorksAgain(t *testing.T) {
	t.Parallel()

	src := newMirrorSource(failingMirror())
	src.afterSync = []dashboard.PushMirrorState{{Name: "m1", Host: "mirror.example.net", LastUpdate: mirrorSyncedAt.Add(time.Hour)}}

	got := syncMirrors(t, src)

	assert.Equal(t, "worksAgain", got["result"])
	assert.Equal(t, 1, src.synced)
}

func TestSyncPushMirrors_StillFailingSaysWhy(t *testing.T) {
	t.Parallel()

	src := newMirrorSource(failingMirror())
	src.afterSync = []dashboard.PushMirrorState{{Name: "m1", Host: "mirror.example.net", Error: "The connection timed out.", LastUpdate: mirrorSyncedAt.Add(time.Hour)}}

	got := syncMirrors(t, src)

	assert.Equal(t, "stillFailing", got["result"])
	assert.Equal(t, "The connection timed out.", got["error"])
}

func TestSyncPushMirrors_NothingNewInTimeIsPending(t *testing.T) {
	t.Parallel()

	src := newMirrorSource(failingMirror())
	src.afterSync = src.states

	assert.Equal(t, "pending", syncMirrors(t, src)["result"])
}

func TestSyncPushMirrors_ATokenThatMayNotSyncIsToldSo(t *testing.T) {
	t.Parallel()

	src := newMirrorSource(failingMirror())
	src.syncErr = dashboard.ErrMirrorSyncNotAllowed

	assert.Equal(t, "notAllowed", syncMirrors(t, src)["result"])
}

func TestSyncPushMirrors_ARepositoryTheBoardDoesNotFollowIsNotFound(t *testing.T) {
	t.Parallel()

	src := newMirrorSource()
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src, fastMirrorSync)

	status, _, _ := doMirrors(t, http.MethodPost, srvURL, "/api/v1/push-mirrors/sync", cookie, "", `{"forge":"forgejo","fullName":"x/y"}`)

	assert.Equal(t, http.StatusNotFound, status)
	assert.Zero(t, src.synced)
}

func TestSyncPushMirrors_ATokenIsRefusedForASessionOnlyAction(t *testing.T) {
	t.Parallel()

	src := newMirrorSource(failingMirror())
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src, fastMirrorSync)
	token := createAPIToken(t, srvURL, cookie)

	status, _, _ := doMirrors(t, http.MethodPost, srvURL, "/api/v1/push-mirrors/sync", nil, token, `{"forge":"forgejo","fullName":"o/r"}`)

	assert.Equal(t, http.StatusForbidden, status)
	assert.Zero(t, src.synced)
}

func TestSyncPushMirrors_AForgeWithoutPushMirrorsIsRefusedUpFront(t *testing.T) {
	t.Parallel()

	src := newMirrorSource(failingMirror())
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src, fastMirrorSync)

	status, _, _ := doMirrors(t, http.MethodPost, srvURL, "/api/v1/push-mirrors/sync", cookie, "", `{"forge":"github","fullName":"o/r"}`)

	assert.Equal(t, http.StatusBadRequest, status)
	assert.Zero(t, src.synced)
}

func TestSyncPushMirrors_AReadThatFailsBeforeTheSyncCannotSayItWorked(t *testing.T) {
	t.Parallel()

	src := newMirrorSource(failingMirror())
	src.readErr = errors.New("forge unreachable")

	assert.Equal(t, "pending", syncMirrors(t, src)["result"])
	assert.Equal(t, 1, src.synced)
}

func TestSyncPushMirrors_NobodyIsRefused(t *testing.T) {
	t.Parallel()

	srvURL, _ := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, newMirrorSource(), fastMirrorSync)

	status, _, _ := doMirrors(t, http.MethodPost, srvURL, "/api/v1/push-mirrors/sync", nil, "", `{"forge":"forgejo","fullName":"o/r"}`)

	assert.Equal(t, http.StatusUnauthorized, status)
}
