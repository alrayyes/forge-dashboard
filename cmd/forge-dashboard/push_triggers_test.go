package main

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type triggerBoard struct {
	branch dashboard.BranchStatusRecorder
	review dashboard.ReviewRequestRecorder
	alert  dashboard.SecurityAlertRecorder
}

func (b *triggerBoard) SetBranchStatusRecorder(r dashboard.BranchStatusRecorder)   { b.branch = r }
func (b *triggerBoard) SetReviewRequestRecorder(r dashboard.ReviewRequestRecorder) { b.review = r }
func (b *triggerBoard) SetSecurityAlertRecorder(r dashboard.SecurityAlertRecorder) { b.alert = r }

type memoryStore struct {
	mu    sync.Mutex
	subs  []push.Subscription
	vapid *push.VAPID
}

func (s *memoryStore) PushPreferences(context.Context) (push.Preferences, bool, error) {
	return push.Preferences{}, false, nil
}
func (s *memoryStore) SavePushPreferences(context.Context, push.Preferences) error { return nil }
func (s *memoryStore) PushSubscriptions(context.Context) ([]push.Subscription, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]push.Subscription(nil), s.subs...), nil
}

func (s *memoryStore) SavePushSubscription(_ context.Context, sub push.Subscription) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.subs = append(s.subs, sub)

	return nil
}
func (s *memoryStore) DeletePushSubscription(context.Context, string) error { return nil }
func (s *memoryStore) PushVAPID(context.Context) (push.VAPID, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.vapid == nil {
		return push.VAPID{}, false, nil
	}

	return *s.vapid, true, nil
}

func (s *memoryStore) SavePushVAPIDIfAbsent(_ context.Context, k push.VAPID) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.vapid = &k

	return nil
}

type titleSender struct {
	titles chan string
}

func (s titleSender) Send(_ context.Context, _ push.Subscription, payload []byte, _ push.VAPID) error {
	var p push.Payload
	if err := json.Unmarshal(payload, &p); err != nil {
		return fmt.Errorf("decode payload: %w", err)
	}
	s.titles <- p.Title

	return nil
}

func TestWirePushTriggers_EveryRecorderIsTheNotifierOfThePushService(t *testing.T) {
	t.Parallel()
	svc := push.NewService(&memoryStore{}, titleSender{titles: make(chan string, 1)}, push.GenerateVAPID)
	board := &triggerBoard{}

	wirePushTriggers(board, branchStatusEvents{}, svc)

	branch, ok := board.branch.(branchStatusNotify)
	require.True(t, ok, "the default branch recorder is not set")
	assert.Same(t, svc, branch.notifier)
	review, ok := board.review.(reviewRequestNotify)
	require.True(t, ok, "the review request recorder is not set")
	assert.Same(t, svc, review.notifier)
	alert, ok := board.alert.(securityAlertNotify)
	require.True(t, ok, "the security alert recorder is not set")
	assert.Same(t, svc, alert.notifier)
}

// A security alert the board records reaches a device that turned notifications on.
func TestWirePushTriggers_ASecurityAlertReachesTheDevice(t *testing.T) {
	t.Parallel()
	sender := titleSender{titles: make(chan string, 1)}
	svc := push.NewService(&memoryStore{}, sender, push.GenerateVAPID)
	require.NoError(t, svc.Subscribe(t.Context(), push.Subscription{Endpoint: "https://push.example/phone", P256dh: "k", Auth: "a"}))
	board := &triggerBoard{}
	wirePushTriggers(board, branchStatusEvents{}, svc)

	board.alert.RecordSecurityAlert(t.Context(), dashboard.SecurityAlert{Forge: dashboard.ForgeGitHub, Repo: "o/r", New: 1})

	select {
	case title := <-sender.titles:
		assert.Equal(t, "o/r: a new security alert", title)
	case <-time.After(5 * time.Second):
		t.Fatal("no notice arrived")
	}
}
