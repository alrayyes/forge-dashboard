package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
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

// titleSender keeps the title of every notification sent.
type titleSender struct {
	mu     sync.Mutex
	titles []string
}

func (s *titleSender) Send(_ context.Context, _ push.Subscription, payload []byte, _ push.VAPID) error {
	var p push.Payload
	if err := json.Unmarshal(payload, &p); err != nil {
		return err //nolint:wrapcheck // a test fake
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.titles = append(s.titles, p.Title)

	return nil
}

func (s *titleSender) sent() []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]string(nil), s.titles...)
}

// watchedRunners follows one repository whose runners are scripted.
type watchedRunners struct {
	fakeSecretSource

	mu      sync.Mutex
	offline []string
	readErr error
	reads   int
}

func (f *watchedRunners) ReadRunners(context.Context, string, string) ([]dashboard.Runner, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reads++
	var out []dashboard.Runner
	for _, id := range f.offline {
		out = append(out, dashboard.Runner{ID: id, Name: "demo-runner-" + id})
	}

	return out, f.readErr
}

func (f *watchedRunners) set(readErr error, offline ...string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.readErr, f.offline = readErr, offline
}

func (f *watchedRunners) readCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.reads
}

func (f *fakeMirrorSource) script(readErr error, states ...dashboard.PushMirrorState) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.readErr, f.states = readErr, states
}

func (c *runnerClock) read() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.now
}

type watched struct {
	watch  *api.WaitingWatch
	sender *titleSender
	push   *push.Service
	store  *settings.Store
	clock  *runnerClock
	deps   api.Deps
	srvURL string
	cookie *http.Cookie
}

// check is one round of the background watcher, long enough after the last
// for every read to be asked again.
func (w watched) check(t *testing.T, rounds int) {
	t.Helper()
	for range rounds {
		w.clock.tick()
		w.watch.Check(t.Context())
	}
}

func newWatched(t *testing.T, forge dashboard.Forge, source dashboard.Source, mods ...func(*api.Deps)) watched {
	t.Helper()
	w := watched{sender: &titleSender{}, clock: &runnerClock{now: time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)}}
	var deps api.Deps
	mods = append(mods, func(d *api.Deps) {
		d.Push = push.NewService(d.SettingsStore, w.sender, push.GenerateVAPID)
		d.RunnerWatch = &dashboard.RunnerWatch{Now: w.clock.read}
		d.MirrorReads = api.NewMirrorReads()
		d.MirrorReads.Now = w.clock.read
		d.NoticeReads = api.NewNoticeReads()
		d.NoticeReads.Now = w.clock.read
		deps = *d
	})
	w.srvURL, w.cookie = newTestServerWithForgeSource(t, forge, source, mods...)
	w.watch, w.push, w.store = api.NewWaitingWatch(deps), deps.Push, deps.SettingsStore
	w.deps = deps
	require.NoError(t, w.push.Subscribe(t.Context(), push.Subscription{Endpoint: "https://push.example/phone", P256dh: "k1", Auth: "a1"}))

	return w
}

func newWatchedRunners(t *testing.T, offline ...string) (watched, *watchedRunners) {
	t.Helper()
	src := &watchedRunners{forge: dashboard.ForgeGitHub, offline: offline}

	return newWatched(t, dashboard.ForgeGitHub, src), src
}

const (
	runnerTitle = "o/r: a self-hosted runner went offline"
	mirrorTitle = "o/r: a push mirror started failing"
)

func TestWaitingWatch_ARunnerAlreadyOfflineAtTheFirstReadIsQuiet(t *testing.T) {
	t.Parallel()
	w, _ := newWatchedRunners(t, "7")

	w.check(t, 4)

	assert.Empty(t, w.sender.sent())
}

func TestWaitingWatch_ARunnerThatGoesOfflineIsToldOnce(t *testing.T) {
	t.Parallel()
	w, src := newWatchedRunners(t)
	w.check(t, 1)

	src.set(nil, "7")
	w.check(t, 1)
	first := w.sender.sent()
	w.check(t, 3)

	assert.Empty(t, first, "one read is a restart, not an outage")
	assert.Equal(t, []string{runnerTitle}, w.sender.sent())
}

func TestWaitingWatch_ARunnerThatComesBackAndGoesAgainIsToldAgain(t *testing.T) {
	t.Parallel()
	w, src := newWatchedRunners(t)
	w.check(t, 1)

	src.set(nil, "7")
	w.check(t, 2)
	src.set(nil)
	w.check(t, 1)
	src.set(nil, "7")
	w.check(t, 2)

	assert.Equal(t, []string{runnerTitle, runnerTitle}, w.sender.sent())
}

func TestWaitingWatch_AFailedReadForgetsNothing(t *testing.T) {
	t.Parallel()
	w, src := newWatchedRunners(t)
	w.check(t, 1)
	src.set(nil, "7")
	w.check(t, 2)

	src.set(errors.New("boom"))
	w.check(t, 1)
	src.set(dashboard.ErrRunnersRefused)
	w.check(t, 1)
	src.set(nil, "7")
	w.check(t, 3)

	assert.Equal(t, []string{runnerTitle}, w.sender.sent())
}

func TestWaitingWatch_AHiddenRunnerIsQuiet(t *testing.T) {
	t.Parallel()
	w, src := newWatchedRunners(t)
	w.check(t, 1)
	require.NoError(t, w.store.HideNeedsYou(t.Context(), []settings.HiddenItem{
		{Kind: settings.HiddenOfflineRunner, Forge: "github", FullName: "o/r", ID: "7"},
	}, time.Time{}))

	src.set(nil, "7")
	w.check(t, 3)

	assert.Empty(t, w.sender.sent())
}

func TestWaitingWatch_NothingIsReadWithTheKindOffAndTurningItOnIsQuiet(t *testing.T) {
	t.Parallel()
	w, src := newWatchedRunners(t)
	w.check(t, 1)
	off := push.DefaultPreferences()
	off.RunnerOffline = false
	require.NoError(t, w.push.SetPreferences(t.Context(), off))
	before := src.readCount()

	src.set(nil, "7")
	w.check(t, 3)
	whileOff := src.readCount()
	require.NoError(t, w.push.SetPreferences(t.Context(), push.DefaultPreferences()))
	w.check(t, 3)

	assert.Equal(t, before, whileOff)
	assert.Empty(t, w.sender.sent())
}

func TestWaitingWatch_ARepositoryIgnoredForPullRequestsIsQuiet(t *testing.T) {
	t.Parallel()
	w, src := newWatchedRunners(t)
	w.check(t, 1)
	require.NoError(t, w.store.IgnoreRepo(t.Context(), "github", "o/r", true, false))
	before := src.readCount()

	src.set(nil, "7")
	w.check(t, 3)

	assert.Equal(t, before, src.readCount())
	assert.Empty(t, w.sender.sent())
}

func TestWaitingWatch_NothingIsReadWithNoDevice(t *testing.T) {
	t.Parallel()
	w, src := newWatchedRunners(t, "7")
	require.NoError(t, w.push.Unsubscribe(t.Context(), "https://push.example/phone"))

	w.check(t, 3)

	assert.Zero(t, src.readCount())
}

func TestWaitingWatch_AForgeConnectedAgainStartsQuiet(t *testing.T) {
	t.Parallel()
	src := &watchedRunners{forge: dashboard.ForgeGitHub}
	var mu sync.Mutex
	connected := true
	w := newWatched(t, dashboard.ForgeGitHub, src, func(d *api.Deps) {
		build := d.BuildSources
		d.BuildSources = func(c settings.Credentials) []dashboard.Source {
			mu.Lock()
			defer mu.Unlock()
			if !connected {
				return nil
			}

			return build(c)
		}
	})
	connect := func(on bool) {
		mu.Lock()
		defer mu.Unlock()
		connected = on
	}
	w.check(t, 1)

	connect(false)
	w.check(t, 1)
	src.set(nil, "7")
	connect(true)
	w.check(t, 3)

	assert.Empty(t, w.sender.sent())
}

func TestWaitingWatch_APushMirrorAlreadyFailingIsQuiet(t *testing.T) {
	t.Parallel()
	w := newWatched(t, dashboard.ForgeForgejo, newMirrorSource(failingMirror()))

	w.check(t, 3)

	assert.Empty(t, w.sender.sent())
}

func TestWaitingWatch_APushMirrorThatStartsFailingIsToldOncePerFailure(t *testing.T) {
	t.Parallel()
	src := newMirrorSource()
	w := newWatched(t, dashboard.ForgeForgejo, src)
	w.check(t, 1)

	src.script(nil, failingMirror())
	w.check(t, 2)
	src.script(errors.New("boom"))
	w.check(t, 1)
	src.script(nil, failingMirror())
	w.check(t, 2)
	once := w.sender.sent()
	src.script(nil, dashboard.PushMirrorState{Name: "m1"})
	w.check(t, 1)
	src.script(nil, failingMirror())
	w.check(t, 2)

	assert.Equal(t, []string{mirrorTitle}, once)
	assert.Equal(t, []string{mirrorTitle, mirrorTitle}, w.sender.sent())
}

func TestWaitingWatch_AHiddenPushMirrorIsQuiet(t *testing.T) {
	t.Parallel()
	src := newMirrorSource()
	var srvURL string
	var cookie *http.Cookie
	sender := &titleSender{}
	clock := &runnerClock{now: time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)}
	var deps api.Deps
	srvURL, cookie = newTestServerWithForgeSource(t, dashboard.ForgeForgejo, src, func(d *api.Deps) {
		d.Push = push.NewService(d.SettingsStore, sender, push.GenerateVAPID)
		d.MirrorReads = api.NewMirrorReads()
		d.MirrorReads.Now = clock.read
		deps = *d
	})
	w := watched{watch: api.NewWaitingWatch(deps), sender: sender, clock: clock}
	require.NoError(t, deps.Push.Subscribe(t.Context(), push.Subscription{Endpoint: "https://push.example/phone", P256dh: "k1", Auth: "a1"}))
	w.check(t, 1)

	// The page sees the failure first and the person hides it there.
	src.script(nil, failingMirror())
	clock.tick()
	clock.tick()
	_, _, body := doMirrors(t, http.MethodGet, srvURL, "/api/v1/push-mirrors", cookie, "", "")
	var page mirrorList
	require.NoError(t, json.Unmarshal([]byte(body), &page))
	require.Len(t, page.Mirrors, 1)
	require.NoError(t, deps.SettingsStore.HideNeedsYou(t.Context(), []settings.HiddenItem{
		{Kind: settings.HiddenPushMirror, Forge: "forgejo", FullName: "o/r", ID: page.Mirrors[0].HideID},
	}, time.Time{}))
	w.check(t, 3)

	assert.Empty(t, sender.sent())
}
