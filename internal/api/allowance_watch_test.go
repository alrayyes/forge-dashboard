package api_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const allowanceTitle = "org-1: less than 20% of included Actions use is left"

type allowanceWatched struct {
	watch   *api.WaitingWatch
	again   func() *api.WaitingWatch // as after a restart
	billing *fakeBilling
	sender  *titleSender
	push    *push.Service
	clock   *runnerClock
	store   *settingspkg.Store
}

// check is one round of the watcher, after wait.
func (w allowanceWatched) check(t *testing.T, wait time.Duration) {
	t.Helper()
	w.clock.mu.Lock()
	w.clock.now = w.clock.now.Add(wait)
	w.clock.mu.Unlock()
	w.watch.Check(t.Context())
}

// spend makes org-1 have used usd of the free plan's $12.
func (w allowanceWatched) spend(usd float64, err error) {
	w.billing.mu.Lock()
	defer w.billing.mu.Unlock()
	w.billing.items = map[string][]dashboard.BillingItem{"org-1": {usage("secret", usd)}}
	w.billing.usageErr = map[string]error{"org-1": err}
}

func newAllowanceWatched(t *testing.T, used float64, sources ...dashboard.Source) allowanceWatched {
	t.Helper()
	if len(sources) == 0 {
		sources = []dashboard.Source{repoListSource{}}
	}

	w := allowanceWatched{
		billing: &fakeBilling{plans: map[string]string{"org-1": "free"}},
		sender:  &titleSender{},
		clock:   &runnerClock{now: time.Date(2026, time.March, 10, 9, 0, 0, 0, time.UTC)},
	}
	w.spend(used, nil)

	var deps api.Deps
	verifier := grantVerifier{fakeAppVerifier: &fakeAppVerifier{}, grants: map[int64]api.InstallationGrant{1: orgGrant(), 2: orgGrant()}}
	_, service, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, inUse(verifier), func(d *api.Deps) {
		d.ActionsBilling = w.billing
		d.ManifestNow = w.clock.read
		d.Push = push.NewService(d.SettingsStore, w.sender, push.GenerateVAPID)
		deps = *d
	})
	service.Ensure(t.Context(), sources)
	service.WaitFirstRefresh(t.Context(), 10*time.Second)
	saveInstallations(t, store, connected(1, "org-1"))
	w.store = store

	w.push = deps.Push
	w.again = func() *api.WaitingWatch { return api.NewWaitingWatch(deps) }
	w.watch = w.again()
	require.NoError(t, w.push.Subscribe(t.Context(), push.Subscription{Endpoint: "https://push.example/phone", P256dh: "k1", Auth: "a1"}))

	return w
}

func TestAllowanceWatch_LessThanAFifthLeftIsToldOnceAMonth(t *testing.T) {
	t.Parallel()
	w := newAllowanceWatched(t, 9.6) // $2.40 of $12 is a fifth, not less

	w.check(t, 0)
	atAFifth := w.sender.sent()
	w.spend(9.61, nil)
	w.check(t, 6*time.Hour)
	w.check(t, 6*time.Hour)

	assert.Empty(t, atAFifth)
	assert.Equal(t, []string{allowanceTitle}, w.sender.sent())

	w.check(t, 31*24*time.Hour)

	assert.Equal(t, []string{allowanceTitle, allowanceTitle}, w.sender.sent(), "a new month")
}

func TestAllowanceWatch_ARestartDoesNotTellItAgain(t *testing.T) {
	t.Parallel()
	w := newAllowanceWatched(t, 11)
	w.check(t, 0)

	w.watch = w.again()
	w.check(t, time.Hour)

	assert.Equal(t, []string{allowanceTitle}, w.sender.sent())
}

func TestAllowanceWatch_AFailedReadDoesNotReset(t *testing.T) {
	t.Parallel()
	w := newAllowanceWatched(t, 11)
	w.check(t, 0)

	w.spend(11, errors.New("boom"))
	w.check(t, 6*time.Hour)
	w.spend(11, nil)
	w.check(t, 6*time.Hour)

	assert.Equal(t, []string{allowanceTitle}, w.sender.sent())
}

func TestAllowanceWatch_AnUnknownFigureOrPlanSaysNothing(t *testing.T) {
	t.Parallel()

	t.Run("no usage report", func(t *testing.T) {
		t.Parallel()
		w := newAllowanceWatched(t, 11)
		w.spend(11, dashboard.ErrBillingUnavailable)

		w.check(t, 0)

		assert.Empty(t, w.sender.sent())
	})

	t.Run("a plan with no published amount", func(t *testing.T) {
		t.Parallel()
		w := newAllowanceWatched(t, 11)
		w.billing.plans["org-1"] = "enterprise"

		w.check(t, 0)

		assert.Empty(t, w.sender.sent())
	})
}

func TestAllowanceWatch_ReadsBillingEverySixHoursUntilTold(t *testing.T) {
	t.Parallel()
	w := newAllowanceWatched(t, 1)

	for range 24 { // six hours of the watcher's rounds, and the one at the start
		w.check(t, 15*time.Minute)
	}
	quiet := len(w.billing.calls())
	w.spend(11, nil)
	w.check(t, 15*time.Minute)
	told := len(w.billing.calls())
	w.check(t, 24*time.Hour)

	assert.Equal(t, 2, quiet, "one usage and one plan read")
	assert.Equal(t, 4, told)
	assert.Len(t, w.billing.calls(), told, "nothing more to ask this month")
}

func TestAllowanceWatch_NothingIsReadWithTheSwitchOffOrNoDevice(t *testing.T) {
	t.Parallel()

	t.Run("switch off", func(t *testing.T) {
		t.Parallel()
		w := newAllowanceWatched(t, 11)
		off := push.DefaultPreferences()
		off.ActionsAllowanceLow = false
		require.NoError(t, w.push.SetPreferences(t.Context(), off))

		w.check(t, 0)

		assert.Empty(t, w.billing.calls())
		assert.Empty(t, w.sender.sent())
	})

	t.Run("no device", func(t *testing.T) {
		t.Parallel()
		w := newAllowanceWatched(t, 11)
		require.NoError(t, w.push.Unsubscribe(t.Context(), "https://push.example/phone"))

		w.check(t, 0)

		assert.Empty(t, w.billing.calls())
	})
}

// Unread, a public repository's use would count and the figure err low.
func TestAllowanceWatch_SaysNothingUntilGitHubHasBeenRead(t *testing.T) {
	t.Parallel()
	w := newAllowanceWatched(t, 11, unreadGitHub{})

	w.check(t, 0)

	assert.Empty(t, w.billing.calls())
	assert.Empty(t, w.sender.sent())
}

// A failed installation's repositories are missing, so none is known public.
func TestAllowanceWatch_AFailedInstallationsAccountIsNotToldOf(t *testing.T) {
	t.Parallel()
	w := newAllowanceWatched(t, 11, githubHealth{health: dashboard.ForgeHealth{
		Forge: dashboard.ForgeGitHub, Reachable: true,
		FailedInstallations: []dashboard.FailedInstallation{{InstallationID: 1, Account: "org-1"}},
	}})
	saveInstallations(t, w.store, connected(2, "org-2"))
	w.billing.mu.Lock()
	w.billing.plans["org-2"] = "free"
	w.billing.items["org-2"] = []dashboard.BillingItem{usage("secret", 11)}
	w.billing.mu.Unlock()

	w.check(t, 0)

	assert.Equal(t, []string{"org-2: less than 20% of included Actions use is left"}, w.sender.sent())
}

// A first pass that stopped waiting answers for no repository yet.
func TestAllowanceWatch_SaysNothingWhileGitHubsFirstReadIsStillOut(t *testing.T) {
	t.Parallel()
	w := newAllowanceWatched(t, 11, githubHealth{health: dashboard.ForgeHealth{
		Forge: dashboard.ForgeGitHub, Reachable: true, Cause: dashboard.ForgeCauseSlow,
	}})

	w.check(t, 0)

	assert.Empty(t, w.billing.calls())
	assert.Empty(t, w.sender.sent())
}

// githubHealth is a GitHub that answers with health and no rows.
type githubHealth struct {
	repoListSource
	health dashboard.ForgeHealth
}

func (g githubHealth) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{Health: g.health}
}

// unreadGitHub is a GitHub that didn't answer.
type unreadGitHub struct{ repoListSource }

func (unreadGitHub) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub}}
}
