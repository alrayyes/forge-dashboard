package api_test

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const reportTitle = "o/r: a vulnerability was reported privately"

// watchedReports follows one repository whose private reports are scripted.
type watchedReports struct {
	fakeSecretSource

	mu      sync.Mutex
	open    []string
	readErr error
	reads   int
	// degraded, when set, is the health of a fetch that lost o/r's row.
	degraded *dashboard.ForgeHealth
}

func (f *watchedReports) Fetch(ctx context.Context) dashboard.Result {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.degraded == nil {
		return f.fakeSecretSource.Fetch(ctx)
	}

	return dashboard.Result{
		Health:    *f.degraded,
		Repos:     []dashboard.Repo{{Forge: f.forge, FullName: "p/other"}},
		Unchanged: []string{"o/r"},
	}
}

func (f *watchedReports) degrade(t *testing.T, w watched, health *dashboard.ForgeHealth) {
	t.Helper()
	f.mu.Lock()
	f.degraded = health
	f.mu.Unlock()
	require.True(t, w.deps.Service.RefreshNow(t.Context()))
}

func (f *watchedReports) ReadVulnerabilityReports(_ context.Context, owner, name string) ([]dashboard.VulnerabilityReport, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reads++
	var out []dashboard.VulnerabilityReport
	open := f.open
	if name != "r" {
		open = nil
	}
	for _, id := range open {
		out = append(out, dashboard.VulnerabilityReport{
			Forge: dashboard.ForgeGitHub, Repo: owner + "/" + name, ID: id, Title: "demo report title",
		})
	}

	return out, f.readErr
}

func (f *watchedReports) set(readErr error, open ...string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.readErr, f.open = readErr, open
}

func (f *watchedReports) readCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.reads
}

func newWatchedReports(t *testing.T, open []string, mods ...func(*api.Deps)) (watched, *watchedReports) {
	t.Helper()
	src := &watchedReports{forge: dashboard.ForgeGitHub, open: open}

	return newWatched(t, dashboard.ForgeGitHub, src, mods...), src
}

func TestReportWatch_AReportAlreadyWaitingAtTheFirstReadIsQuiet(t *testing.T) {
	t.Parallel()
	w, src := newWatchedReports(t, []string{"GHSA-demo-1"})

	w.check(t, 3)

	assert.Positive(t, src.readCount())
	assert.Empty(t, w.sender.sent())
}

func TestReportWatch_ANewReportIsToldOnce(t *testing.T) {
	t.Parallel()
	w, src := newWatchedReports(t, nil)
	w.check(t, 1)

	src.set(nil, "GHSA-demo-1")
	w.check(t, 1)
	src.set(nil)
	w.check(t, 1)
	src.set(nil, "GHSA-demo-1")
	w.check(t, 2)

	assert.Equal(t, []string{reportTitle}, w.sender.sent())
}

func TestReportWatch_ARestartRepeatsNothingAndTellsWhatArrivedMeanwhile(t *testing.T) {
	t.Parallel()
	w, src := newWatchedReports(t, nil)
	w.check(t, 1)
	src.set(nil, "GHSA-demo-1")
	w.check(t, 1)

	src.set(nil, "GHSA-demo-1", "GHSA-demo-2")
	w.watch = api.NewWaitingWatch(w.deps)
	w.check(t, 2)

	assert.Equal(t, []string{reportTitle, reportTitle}, w.sender.sent())
}

// A failed read still hands back what was read before, and says nothing of
// what is open now.
func TestReportWatch_AReadThatDidNotAnswerSaysNothing(t *testing.T) {
	t.Parallel()

	for name, readErr := range map[string]error{"failed": assert.AnError, "refused": dashboard.ErrReadRefused} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			w, src := newWatchedReports(t, nil)
			src.set(readErr, "GHSA-demo-1")
			w.check(t, 2)

			// The first answer is the first read.
			src.set(nil, "GHSA-demo-1")
			w.check(t, 1)
			src.set(readErr, "GHSA-demo-1", "GHSA-demo-2")
			w.check(t, 1)

			assert.Empty(t, w.sender.sent())
		})
	}
}

func TestReportWatch_AHiddenReportIsQuietAlsoOnceShownAgain(t *testing.T) {
	t.Parallel()
	w, src := newWatchedReports(t, nil)
	w.check(t, 1)
	hidden := []settings.HiddenItem{
		{Kind: settings.HiddenVulnerabilityReport, Forge: "github", FullName: "o/r", ID: "GHSA-demo-1"},
	}
	require.NoError(t, w.store.HideNeedsYou(t.Context(), hidden, time.Time{}))

	src.set(nil, "GHSA-demo-1")
	w.check(t, 2)
	require.NoError(t, w.store.UnhideNeedsYou(t.Context(), hidden))
	w.check(t, 2)

	assert.Empty(t, w.sender.sent())
}

func TestReportWatch_ARepositoryIgnoredForPullRequestsIsQuiet(t *testing.T) {
	t.Parallel()
	w, src := newWatchedReports(t, nil)
	w.check(t, 1)
	require.NoError(t, w.store.IgnoreRepo(t.Context(), "github", "o/r", true, false))
	before := src.readCount()

	src.set(nil, "GHSA-demo-1")
	w.check(t, 2)
	assert.Equal(t, before, src.readCount())

	require.NoError(t, w.store.IgnoreRepo(t.Context(), "github", "o/r", false, false))
	w.check(t, 2)
	assert.Empty(t, w.sender.sent(), "followed again is a first read")
}

// A forge that did not fully answer may list fewer repositories than are
// followed, so they stay watched and tell what arrived meanwhile.
func TestReportWatch_ARepositoryMissingFromADegradedForgeStaysWatched(t *testing.T) {
	t.Parallel()

	failed := []dashboard.FailedInstallation{{InstallationID: 1, ErrorKind: dashboard.ForgeErrorUpstream}}
	for name, health := range map[string]dashboard.ForgeHealth{
		"failed installation": {Reachable: true, FailedInstallations: failed},
		"starting":            {Starting: true},
		"unreachable":         {ErrorKind: dashboard.ForgeErrorUpstream, Error: "boom"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			health.Forge = dashboard.ForgeGitHub
			w, src := newWatchedReports(t, nil)
			w.check(t, 1)

			src.degrade(t, w, &health)
			w.check(t, 1)
			src.set(nil, "GHSA-demo-1")
			src.degrade(t, w, nil)
			w.check(t, 1)

			assert.Equal(t, []string{reportTitle}, w.sender.sent())
		})
	}
}

func TestReportWatch_AnIgnoredRepositoryIsDroppedWhileTheForgeIsDegraded(t *testing.T) {
	t.Parallel()
	w, src := newWatchedReports(t, nil)
	w.check(t, 1)
	src.degrade(t, w, &dashboard.ForgeHealth{
		Forge: dashboard.ForgeGitHub, Reachable: true,
		FailedInstallations: []dashboard.FailedInstallation{{InstallationID: 1, ErrorKind: dashboard.ForgeErrorUpstream}},
	})
	require.NoError(t, w.store.IgnoreRepo(t.Context(), "github", "o/r", true, false))

	w.check(t, 1)

	repos, err := w.store.WatchedVulnerabilityReportRepos(t.Context())
	require.NoError(t, err)
	assert.False(t, repos["o/r"])
}

func TestReportWatch_NothingIsReadWithTheKindOffAndTurningItOnIsQuiet(t *testing.T) {
	t.Parallel()
	w, src := newWatchedReports(t, nil)
	w.check(t, 1)
	off := push.DefaultPreferences()
	off.VulnerabilityReported = false
	require.NoError(t, w.push.SetPreferences(t.Context(), off))
	before := src.readCount()

	src.set(nil, "GHSA-demo-1")
	w.check(t, 2)
	assert.Equal(t, before, src.readCount())

	require.NoError(t, w.push.SetPreferences(t.Context(), push.DefaultPreferences()))
	w.check(t, 2)
	assert.Empty(t, w.sender.sent())
}

func TestReportWatch_NothingIsReadWithNoDevice(t *testing.T) {
	t.Parallel()
	w, src := newWatchedReports(t, nil)
	require.NoError(t, w.push.Unsubscribe(t.Context(), "https://push.example/phone"))

	w.check(t, 2)

	assert.Zero(t, src.readCount())
}

func TestReportWatch_ADeliveryIsReadAtOnce(t *testing.T) {
	t.Parallel()
	w, src := newWatchedReports(t, nil, func(d *api.Deps) { d.ReportDelivered = api.NewNudge() })
	token, secret := webhookCredentials(t, w.srvURL, w.cookie)
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		defer close(done)
		w.watch.Run(ctx)
	}()
	defer func() { cancel(); <-done }()
	require.Eventually(t, func() bool {
		repos, err := w.store.WatchedVulnerabilityReportRepos(t.Context())

		return err == nil && repos["o/r"]
	}, pollBudget, 10*time.Millisecond)

	src.set(nil, "GHSA-demo-1")
	body := `{"action":"reported","repository_advisory":{"ghsa_id":"GHSA-demo-1"},"repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"}}}`
	req, err := http.NewRequest(http.MethodPost, w.srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("X-GitHub-Event", "repository_advisory")
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	assert.Eventually(t, func() bool { return len(w.sender.sent()) == 1 }, pollBudget, 10*time.Millisecond)
}
