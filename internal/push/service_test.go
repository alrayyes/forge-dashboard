package push_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeStore struct {
	mu    sync.Mutex
	prefs *push.Preferences
	subs  map[string]push.Subscription
	vapid *push.VAPID
}

func newFakeStore() *fakeStore { return &fakeStore{subs: map[string]push.Subscription{}} }

func (f *fakeStore) PushPreferences(context.Context) (push.Preferences, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.prefs == nil {
		return push.Preferences{}, false, nil
	}

	return *f.prefs, true, nil
}

func (f *fakeStore) SavePushPreferences(_ context.Context, p push.Preferences) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.prefs = &p

	return nil
}

func (f *fakeStore) PushSubscriptions(context.Context) ([]push.Subscription, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []push.Subscription
	for _, s := range f.subs {
		out = append(out, s)
	}

	return out, nil
}

func (f *fakeStore) SavePushSubscription(_ context.Context, s push.Subscription) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.subs[s.Endpoint] = s

	return nil
}

func (f *fakeStore) DeletePushSubscription(_ context.Context, endpoint string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.subs, endpoint)

	return nil
}

func (f *fakeStore) PushVAPID(context.Context) (push.VAPID, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.vapid == nil {
		return push.VAPID{}, false, nil
	}

	return *f.vapid, true, nil
}

func (f *fakeStore) SavePushVAPIDIfAbsent(_ context.Context, k push.VAPID) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.vapid == nil {
		f.vapid = &k
	}

	return nil
}

type sent struct {
	to      push.Subscription
	payload push.Payload
}

type fakeSender struct {
	mu   sync.Mutex
	sent []sent
	gone map[string]bool
	fail map[string]bool
}

func (f *fakeSender) Send(_ context.Context, to push.Subscription, payload []byte, _ push.VAPID) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.gone[to.Endpoint] {
		return push.ErrGone
	}
	if f.fail[to.Endpoint] {
		return errors.New("push service unavailable")
	}
	var p push.Payload
	if err := json.Unmarshal(payload, &p); err != nil {
		return fmt.Errorf("decode payload: %w", err)
	}
	f.sent = append(f.sent, sent{to: to, payload: p})

	return nil
}

func (f *fakeSender) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return len(f.sent)
}

func newService(t *testing.T) (*push.Service, *fakeStore, *fakeSender) {
	t.Helper()
	store, sender := newFakeStore(), &fakeSender{gone: map[string]bool{}, fail: map[string]bool{}}
	svc := push.NewService(store, sender, func() (push.VAPID, error) {
		return push.VAPID{Public: "pub", Private: "priv"}, nil
	})

	return svc, store, sender
}

var (
	phone  = push.Subscription{Endpoint: "https://push.example/phone", P256dh: "k1", Auth: "a1"}
	laptop = push.Subscription{Endpoint: "https://push.example/laptop", P256dh: "k2", Auth: "a2"}
)

func redChange() dashboard.BranchStatusChange {
	return dashboard.BranchStatusChange{
		At: time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC), Forge: dashboard.Forge("github"),
		Repo: "octo-demo/widgets", Branch: "main", From: dashboard.MainBranchPassed, To: dashboard.MainBranchFailed,
	}
}

func TestService_NothingIsSentToADeviceThatNeverTurnedNotificationsOn(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)

	svc.BranchStatusChanged(t.Context(), redChange())

	assert.Zero(t, sender.count())
}

func TestService_AMainBranchGoingRedSendsOneNotificationToEveryDevice(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	require.NoError(t, svc.Subscribe(t.Context(), laptop))

	svc.BranchStatusChanged(t.Context(), redChange())

	require.Equal(t, 2, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: main is red", got.Title)
	assert.Equal(t, "Open Forge Board to see what failed", got.Body)
	assert.NotEmpty(t, got.Tag)
	// The Branches page's own filter, which only reads a forge and a name.
	assert.Equal(t, "/?repo=github%3Aocto-demo%2Fwidgets", got.URL)
}

func TestService_ABranchThatStaysRedIsNotAnnouncedAgain(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))

	first := redChange()
	svc.BranchStatusChanged(t.Context(), first)
	running := first
	running.From, running.To = dashboard.MainBranchFailed, dashboard.MainBranchRunning
	svc.BranchStatusChanged(t.Context(), running)
	again := first
	again.From = dashboard.MainBranchRunning
	svc.BranchStatusChanged(t.Context(), again)

	assert.Equal(t, 1, sender.count())
}

func TestService_AKindTurnedOffSendsNothing(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	prefs := push.DefaultPreferences()
	prefs.BranchRed = false
	require.NoError(t, svc.SetPreferences(t.Context(), prefs))

	svc.BranchStatusChanged(t.Context(), redChange())

	assert.Zero(t, sender.count())
}

func TestService_GreenAgainIsOffByDefault(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	svc.BranchStatusChanged(t.Context(), redChange())
	green := redChange()
	green.At = green.At.Add(42 * time.Minute)
	green.From, green.To = dashboard.MainBranchFailed, dashboard.MainBranchPassed

	svc.BranchStatusChanged(t.Context(), green)

	assert.Equal(t, 1, sender.count(), "only the red one")
}

func TestService_GreenAgainReplacesTheRedOneAndSaysHowLongItWasRed(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	prefs := push.DefaultPreferences()
	prefs.BranchGreen = true
	require.NoError(t, svc.SetPreferences(t.Context(), prefs))
	svc.BranchStatusChanged(t.Context(), redChange())
	green := redChange()
	green.At = green.At.Add(42 * time.Minute)
	green.From, green.To = dashboard.MainBranchFailed, dashboard.MainBranchPassed

	svc.BranchStatusChanged(t.Context(), green)

	require.Equal(t, 2, sender.count())
	red, back := sender.sent[0].payload, sender.sent[1].payload
	assert.Equal(t, "octo-demo/widgets: main is green again", back.Title)
	assert.Equal(t, "Red for 42 minutes", back.Body)
	assert.Equal(t, red.Tag, back.Tag, "the same tag makes the phone replace the red notification")
}

func TestService_ARunHeldForApprovalIsAnnouncedOnce(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	held := redChange()
	held.Repo, held.From, held.To = "demo-lab/portal", dashboard.MainBranchRunning, dashboard.MainBranchAwaitingApproval

	svc.BranchStatusChanged(t.Context(), held)
	svc.BranchStatusChanged(t.Context(), held)

	require.Equal(t, 1, sender.count())
	assert.Equal(t, "demo-lab/portal: a run needs your approval", sender.sent[0].payload.Title)
	assert.Equal(t, "A run on main is waiting to start", sender.sent[0].payload.Body)
	assert.Equal(t, "/?open=pipeline&repo=github%3Ademo-lab%2Fportal", sender.sent[0].payload.URL)
}

func TestService_AGoneSubscriptionIsRemoved(t *testing.T) {
	t.Parallel()
	svc, store, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	require.NoError(t, svc.Subscribe(t.Context(), laptop))
	sender.gone[phone.Endpoint] = true

	svc.BranchStatusChanged(t.Context(), redChange())

	assert.Equal(t, 1, sender.count(), "the other device still gets it")
	subs, err := store.PushSubscriptions(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []push.Subscription{laptop}, subs)
}

func TestService_AFailedSendKeepsTheSubscription(t *testing.T) {
	t.Parallel()
	svc, store, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	sender.fail[phone.Endpoint] = true

	svc.BranchStatusChanged(t.Context(), redChange())

	subs, err := store.PushSubscriptions(t.Context())
	require.NoError(t, err)
	assert.Len(t, subs, 1)
}

func TestService_SendTestReachesOnlyTheDeviceThatAsked(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	require.NoError(t, svc.Subscribe(t.Context(), laptop))

	require.NoError(t, svc.SendTest(t.Context(), laptop.Endpoint))

	require.Equal(t, 1, sender.count())
	assert.Equal(t, laptop.Endpoint, sender.sent[0].to.Endpoint)
	assert.Equal(t, "Forge Board: test notification", sender.sent[0].payload.Title)
}

func TestService_SendTestToAnUnknownDeviceSaysSo(t *testing.T) {
	t.Parallel()
	svc, _, _ := newService(t)

	assert.ErrorIs(t, svc.SendTest(t.Context(), "https://push.example/nobody"), push.ErrUnknownDevice)
}

func TestService_SubscribeRefusesWhatIsNotAPushSubscription(t *testing.T) {
	t.Parallel()
	svc, _, _ := newService(t)

	for name, sub := range map[string]push.Subscription{
		"no endpoint":    {P256dh: "k", Auth: "a"},
		"plain http":     {Endpoint: "http://push.example/x", P256dh: "k", Auth: "a"},
		"no p256dh":      {Endpoint: "https://push.example/x", Auth: "a"},
		"no auth secret": {Endpoint: "https://push.example/x", P256dh: "k"},
	} {
		assert.ErrorIs(t, svc.Subscribe(t.Context(), sub), push.ErrInvalidSubscription, name)
	}
}

func TestService_ConfigGeneratesTheVAPIDKeyOnceAndKeepsIt(t *testing.T) {
	t.Parallel()
	calls := 0
	store := newFakeStore()
	svc := push.NewService(store, &fakeSender{}, func() (push.VAPID, error) {
		calls++

		return push.VAPID{Public: "pub", Private: "priv"}, nil
	})

	first, err := svc.Config(t.Context())
	require.NoError(t, err)
	second, err := svc.Config(t.Context())
	require.NoError(t, err)

	assert.Equal(t, "pub", first.VAPIDPublicKey)
	assert.Equal(t, first, second)
	assert.Equal(t, 1, calls)
	assert.Equal(t, push.DefaultPreferences(), first.Events)
}

func TestService_PreferencesRoundTripAndAreSharedByEveryDevice(t *testing.T) {
	t.Parallel()
	svc, _, _ := newService(t)
	want := push.Preferences{BranchGreen: true, ReviewRequested: true}

	require.NoError(t, svc.SetPreferences(t.Context(), want))
	got, err := svc.Config(t.Context())

	require.NoError(t, err)
	assert.Equal(t, want, got.Events)
}

func TestBranchStatusChanged_AnUnknownPriorStateDoesNotCountAsPassing(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	c := redChange()
	c.From = dashboard.MainBranchRunning

	svc.BranchStatusChanged(t.Context(), c)

	assert.Zero(t, sender.count(), "red after running with no known pass before it could be a branch that was already red")
}

func TestBranchStatusChanged_RedAfterARunThatFollowedAPassIsAnnounced(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	c := redChange()
	c.From, c.To = dashboard.MainBranchPassed, dashboard.MainBranchRunning
	svc.BranchStatusChanged(t.Context(), c)
	c.From, c.To = dashboard.MainBranchRunning, dashboard.MainBranchFailed
	svc.BranchStatusChanged(t.Context(), c)

	assert.Equal(t, 1, sender.count())
}

func TestService_SubscribeRefusesAnAddressLiteralThatIsNotPublic(t *testing.T) {
	t.Parallel()
	svc, _, _ := newService(t)

	for _, host := range []string{"127.0.0.1", "10.0.0.5", "169.254.169.254", "[::1]", "[fd00::1]"} {
		err := svc.Subscribe(t.Context(), push.Subscription{Endpoint: "https://" + host + "/x", P256dh: "k", Auth: "a"})
		require.ErrorIs(t, err, push.ErrInvalidSubscription, host)
	}
}

func TestService_SubscribeStopsAtTheDeviceCap(t *testing.T) {
	t.Parallel()
	svc, _, _ := newService(t)
	for i := range push.MaxDevices {
		require.NoError(t, svc.Subscribe(t.Context(), push.Subscription{
			Endpoint: fmt.Sprintf("https://push.example/%d", i), P256dh: "k", Auth: "a",
		}))
	}

	err := svc.Subscribe(t.Context(), push.Subscription{Endpoint: "https://push.example/one-more", P256dh: "k", Auth: "a"})
	require.ErrorIs(t, err, push.ErrTooManyDevices)

	renewed := push.Subscription{Endpoint: "https://push.example/0", P256dh: "k2", Auth: "a2"}
	require.NoError(t, svc.Subscribe(t.Context(), renewed), "a known device can renew its keys at the cap")
}
