package api_test

import (
	"context"
	"encoding/json"
	"errors"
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

// needsYouSource follows one repository with one of each live item, all of which a
// test can take away or make unreadable.
type needsYouSource struct {
	fakeSecretSource

	mu        sync.Mutex
	resolved  bool
	readErr   error
	runnerErr error
	down      bool
}

func (f *needsYouSource) setDown(down bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.down = down
}

func (f *needsYouSource) Fetch(ctx context.Context) dashboard.Result {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.down {
		return dashboard.Result{Health: dashboard.ForgeHealth{Forge: f.forge}}
	}

	return f.fakeSecretSource.Fetch(ctx)
}

func (f *needsYouSource) set(resolved bool, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.resolved, f.readErr, f.runnerErr = resolved, err, err
}

// setRunners fails only the runner read.
func (f *needsYouSource) setRunners(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.runnerErr = err
}

func (f *needsYouSource) ReadSecretAlerts(ctx context.Context, owner, name string) ([]dashboard.SecretAlert, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.readErr != nil || f.resolved {
		return nil, f.readErr
	}

	return f.fakeSecretSource.ReadSecretAlerts(ctx, owner, name)
}

func (f *needsYouSource) ReadVulnerabilityReports(_ context.Context, owner, name string) ([]dashboard.VulnerabilityReport, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.readErr != nil || f.resolved {
		return nil, f.readErr
	}

	return []dashboard.VulnerabilityReport{{
		Forge: f.forge, Repo: owner + "/" + name, ID: "GHSA-demo", Title: "A demo report",
		CreatedAt: time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC), URL: "https://github.com/o/r/security/advisories/GHSA-demo",
	}}, nil
}

func (f *needsYouSource) ReadRunners(context.Context, string, string) ([]dashboard.Runner, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.runnerErr != nil {
		return nil, f.runnerErr
	}

	return []dashboard.Runner{{ID: "7", Name: "demo-runner-1", Online: f.resolved}}, nil
}

type needsYouServer struct {
	t      *testing.T
	url    string
	cookie *http.Cookie
	source *needsYouSource
	store  *settings.Store
}

func newNeedsYouServer(t *testing.T) *needsYouServer {
	t.Helper()

	return newNeedsYouServerOver(t, &needsYouSource{forge: dashboard.ForgeGitHub})
}

// newNeedsYouServerOver is newNeedsYouServer over a source set up beforehand,
// for what the first refresh has to see.
func newNeedsYouServerOver(t *testing.T, source *needsYouSource) *needsYouServer {
	t.Helper()
	s := &needsYouServer{t: t, source: source}
	clock := &runnerClock{now: time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)}
	s.url, s.cookie = newTestServerWithForgeSource(t, dashboard.ForgeGitHub, s.source, func(d *api.Deps) {
		d.RunnerWatch = &dashboard.RunnerWatch{Now: clock.tick}
		s.store = d.SettingsStore
	})

	return s
}

func (s *needsYouServer) post(path, body string) int {
	s.t.Helper()
	status, _, _ := doMirrors(s.t, http.MethodPost, s.url, path, s.cookie, "", body)

	return status
}

func needsYouBody(kind, forge, id string, days int) string {
	body := `{"items":[{"kind":"` + kind + `","forge":"` + forge + `","fullName":"o/r","id":"` + id + `"}]`
	if days > 0 {
		d, _ := json.Marshal(days)
		body += `,"days":` + string(d)
	}

	return body + "}"
}

type listedNeedsYou struct {
	HideID      string     `json:"hideId"`
	Hidden      bool       `json:"hidden"`
	HiddenUntil *time.Time `json:"hiddenUntil"`
}

// items reads a list endpoint and returns the items under key.
func (s *needsYouServer) items(path, key string) []listedNeedsYou {
	s.t.Helper()
	req, got := record(s.t, http.MethodGet, s.url+path, s.cookie)
	require.Equal(s.t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(s.t, req, got)
	var body map[string][]listedNeedsYou
	require.NoError(s.t, json.Unmarshal(got.body, &body))

	return body[key]
}

var needsYouLists = []struct{ name, kind, path, key, id string }{
	{"leaked secret", "secretAlert", "/api/v1/secret-alerts", "alerts", "3"},
	{"vulnerability report", "vulnerabilityReport", "/api/v1/vulnerability-reports", "reports", "GHSA-demo"},
	{"offline runner", "offlineRunner", "/api/v1/offline-runners", "runners", "7"},
}

// open reads a list twice, since a runner is named only on its second read.
func (s *needsYouServer) open(path, key string) []listedNeedsYou {
	s.t.Helper()
	s.items(path, key)

	return s.items(path, key)
}

func TestNeedsYouHide_AHiddenItemReadsBackHiddenUntilRestored(t *testing.T) {
	t.Parallel()
	for _, l := range needsYouLists {
		t.Run(l.name, func(t *testing.T) {
			t.Parallel()
			s := newNeedsYouServer(t)
			before := s.open(l.path, l.key)
			require.Len(t, before, 1)
			assert.Equal(t, l.id, before[0].HideID)
			assert.False(t, before[0].Hidden)

			require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", needsYouBody(l.kind, "github", l.id, 0)))
			hidden := s.items(l.path, l.key)
			require.Len(t, hidden, 1)
			assert.True(t, hidden[0].Hidden)
			assert.Nil(t, hidden[0].HiddenUntil)

			require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", needsYouBody(l.kind, "github", l.id, 7)))
			timed := s.items(l.path, l.key)
			require.NotNil(t, timed[0].HiddenUntil)
			assert.WithinDuration(t, time.Now().AddDate(0, 0, 7), *timed[0].HiddenUntil, time.Minute)

			for range 2 {
				require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/unhide", needsYouBody(l.kind, "github", l.id, 0)))
			}
			assert.False(t, s.items(l.path, l.key)[0].Hidden)
		})
	}
}

func TestNeedsYouHide_AResolvedItemForgetsItsHide(t *testing.T) {
	t.Parallel()
	for _, l := range needsYouLists {
		t.Run(l.name, func(t *testing.T) {
			t.Parallel()
			s := newNeedsYouServer(t)
			s.open(l.path, l.key)
			require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", needsYouBody(l.kind, "github", l.id, 0)))

			s.source.set(true, nil)
			assert.Empty(t, s.items(l.path, l.key))
			s.source.set(false, nil)

			back := s.open(l.path, l.key)
			require.Len(t, back, 1)
			assert.False(t, back[0].Hidden)
		})
	}
}

func TestNeedsYouHide_AFailedOrRefusedReadForgetsNothing(t *testing.T) {
	t.Parallel()
	for name, err := range map[string]error{
		"failed":  errors.New("forge down"),
		"refused": dashboard.ErrReadRefused,
	} {
		for _, l := range needsYouLists {
			t.Run(name+" "+l.name, func(t *testing.T) {
				t.Parallel()
				s := newNeedsYouServer(t)
				// Hidden before anything was read, as after a restart.
				item := settings.HiddenItem{Kind: settings.HiddenKind(l.kind), Forge: "github", FullName: "o/r", ID: l.id}
				require.NoError(t, s.store.HideNeedsYou(t.Context(), []settings.HiddenItem{item}, time.Time{}))
				readErr := err
				if l.kind == "offlineRunner" && errors.Is(err, dashboard.ErrReadRefused) {
					readErr = dashboard.ErrRunnersRefused
				}

				s.source.set(false, readErr)
				s.items(l.path, l.key)

				got, herr := s.store.HiddenNeedsYou(t.Context(), time.Now())
				require.NoError(t, herr)
				assert.Contains(t, got, item)
			})
		}
	}
}

func TestNeedsYouHide_APushMirrorThatFailsAgainIsOpen(t *testing.T) {
	t.Parallel()
	src := newMirrorSource(failingMirror())
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src, fastMirrorSync)
	s := &needsYouServer{t: t, url: srvURL, cookie: cookie}
	first := s.items("/api/v1/push-mirrors", "mirrors")
	require.Len(t, first, 1)
	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", needsYouBody("pushMirror", "forgejo", first[0].HideID, 0)))
	assert.True(t, s.items("/api/v1/push-mirrors", "mirrors")[0].Hidden)

	// It recovers, then fails again.
	sync := func(after dashboard.PushMirrorState) {
		src.mu.Lock()
		src.afterSync = []dashboard.PushMirrorState{after}
		src.mu.Unlock()
		require.Equal(t, http.StatusOK, s.post("/api/v1/push-mirrors/sync", `{"forge":"forgejo","fullName":"o/r"}`))
	}
	sync(dashboard.PushMirrorState{Name: "m1", Host: "mirror.example.net", LastUpdate: mirrorSyncedAt.Add(time.Hour)})
	again := failingMirror()
	again.LastUpdate = mirrorSyncedAt.Add(2 * time.Hour)
	sync(again)

	got := s.items("/api/v1/push-mirrors", "mirrors")
	require.Len(t, got, 1)
	assert.NotEqual(t, first[0].HideID, got[0].HideID)
	assert.False(t, got[0].Hidden)
}

func TestNeedsYouHide_AnAccessChangeCanBeHiddenForAWhile(t *testing.T) {
	t.Parallel()
	srvURL, cookie, deliver := newAccessServer(t)
	deliver("member", `{"action":"added","member":{"login":"demo-friend"},`+accessRepoBody+`}`)
	id := listAccess(t, srvURL, cookie).Changes[0].HideID
	s := &needsYouServer{t: t, url: srvURL, cookie: cookie}
	body := `{"items":[{"kind":"accessChange","forge":"github","fullName":"demo-lab/portal","id":"` + id + `"}],"days":1}`

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", body))

	got := s.items("/api/v1/access-changes", "changes")
	require.Len(t, got, 1)
	assert.True(t, got[0].Hidden)
	assert.NotNil(t, got[0].HiddenUntil)
}

func TestNeedsYouHide_AFailedDeploymentIsHiddenForThatFailureOnly(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	row := branchRow("acme/app", dashboard.MainBranchPassed)
	row.Deployments = []dashboard.MainBranchDeployment{
		{Environment: "production", State: dashboard.DeploymentFailed, SHA: "abc1234", At: &at},
		{Environment: "staging", State: dashboard.DeploymentSucceeded, SHA: "abc1234", At: &at},
	}
	srvURL, cookie := newMainBranchesServer(t, []dashboard.MainBranch{row})
	readMainBranchesFrom(t, srvURL, cookie, 1)
	s := &needsYouServer{t: t, url: srvURL, cookie: cookie}
	read := func() []listedNeedsYou {
		req, got := record(t, http.MethodGet, srvURL+"/api/v1/main-branches", cookie)
		validateAgainstSpec(t, req, got)
		var body struct {
			Branches []struct {
				Deployments []listedNeedsYou `json:"deployments"`
			} `json:"branches"`
		}
		require.NoError(t, json.Unmarshal(got.body, &body))
		require.Len(t, body.Branches, 1)

		return body.Branches[0].Deployments
	}
	ids := read()
	require.Len(t, ids, 2)
	assert.Equal(t, "production@2026-12-20T09:00:00Z", ids[0].HideID)
	assert.Empty(t, ids[1].HideID, "only a failed deployment can be hidden")
	body := func(id string) string {
		return strings.Replace(needsYouBody("failedDeployment", "github", id, 0), "o/r", "acme/app", 1)
	}

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", body("production@2026-12-01T00:00:00Z")))
	assert.False(t, read()[0].Hidden, "an earlier failure's hide doesn't cover this one")

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", body(ids[0].HideID)))
	assert.True(t, read()[0].Hidden)
}

func TestNeedsYouHide_RefusesWhatItCannotStore(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)

	for name, body := range map[string]string{
		"not JSON":         "{",
		"no items":         `{"items":[]}`,
		"too many items":   `{"items":[` + strings.TrimSuffix(strings.Repeat(`{"kind":"secretAlert","forge":"github","fullName":"o/r","id":"3"},`, 101), ",") + `]}`,
		"an unknown kind":  needsYouBody("pullRequest", "github", "3", 0),
		"an unknown forge": needsYouBody("secretAlert", "gitlab", "3", 0),
		"no id":            needsYouBody("secretAlert", "github", "", 0),
		"a long id":        needsYouBody("secretAlert", "github", strings.Repeat("x", 513), 0),
		"no owner":         strings.Replace(needsYouBody("secretAlert", "github", "3", 0), "o/r", "r", 1),
		"too many days":    needsYouBody("secretAlert", "github", "3", 366),
	} {
		t.Run(name, func(t *testing.T) {
			assert.Equal(t, http.StatusBadRequest, s.post("/api/v1/needs-you/hide", body))
		})
	}
}

func TestNeedsYouHide_RefusesAnythingButASession(t *testing.T) {
	t.Parallel()
	s := newNeedsYouServer(t)
	token := createAPIToken(t, s.url, s.cookie)

	for _, path := range []string{"/api/v1/needs-you/hide", "/api/v1/needs-you/unhide"} {
		for bearer, want := range map[string]int{token: http.StatusForbidden, "": http.StatusUnauthorized} {
			status, _, _ := doMirrors(t, http.MethodPost, s.url, path, nil, bearer, needsYouBody("secretAlert", "github", "3", 0))
			assert.Equal(t, want, status, path)
		}
	}
}
