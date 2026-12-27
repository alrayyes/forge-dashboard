package api_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const (
	mentionTitle  = "o/r: you were mentioned"
	assignedTitle = "o/r: you were assigned"
)

type watchedNotices struct {
	watched
	src *fakeNoticeSource
}

func newWatchedNotices(t *testing.T) watchedNotices {
	t.Helper()
	src := &fakeNoticeSource{}
	src.forge = dashboard.ForgeForgejo
	w := newWatched(t, dashboard.ForgeForgejo, src)
	require.NoError(t, w.store.SaveForgejoLink(t.Context(), settings.ForgejoLink{
		Instance: "https://git.example", Account: "alice", AccountID: 1, ClientID: "client-id",
		Notifications: true, Token: &oauth2.Token{AccessToken: "a", RefreshToken: "r"},
	}))

	return watchedNotices{watched: w, src: src}
}

// notice is one whose cause happened just now.
func (w watchedNotices) notice(number int, kind dashboard.NoticeKind, id string) dashboard.ForgeNotice {
	n := notice("o/r", number)
	n.Kind, n.HideID, n.At = kind, id, w.clock.read()

	return n
}

func TestNoticeWatch_WhatIsAlreadyUnreadAtTheFirstReadIsQuiet(t *testing.T) {
	t.Parallel()
	w := newWatchedNotices(t)
	w.src.notices = []dashboard.ForgeNotice{w.notice(1, dashboard.NoticeMention, "event-1")}

	w.check(t, 3)

	assert.Empty(t, w.sender.sent())
	assert.Positive(t, w.src.reads.Load())
}

func TestNoticeWatch_ANewMentionOrAssignmentIsToldOnce(t *testing.T) {
	t.Parallel()
	w := newWatchedNotices(t)
	w.check(t, 1)

	w.src.notices = []dashboard.ForgeNotice{
		w.notice(1, dashboard.NoticeMention, "event-1"), w.notice(2, dashboard.NoticeAssigned, "event-2"),
	}
	w.check(t, 3)

	assert.ElementsMatch(t, []string{mentionTitle, assignedTitle}, w.sender.sent())
}

func TestNoticeWatch_AReviewRequestSendsNothing(t *testing.T) {
	t.Parallel()
	w := newWatchedNotices(t)
	w.check(t, 1)

	w.src.notices = []dashboard.ForgeNotice{w.notice(1, dashboard.NoticeReviewRequest, "event-1")}
	w.check(t, 2)

	assert.Empty(t, w.sender.sent())
}

func TestNoticeWatch_ARestartRepeatsNothingAndTellsWhatArrivedMeanwhile(t *testing.T) {
	t.Parallel()
	w := newWatchedNotices(t)
	w.check(t, 1)
	w.src.notices = []dashboard.ForgeNotice{w.notice(1, dashboard.NoticeMention, "event-1")}
	w.check(t, 1)

	w.src.notices = append(w.src.notices, w.notice(2, dashboard.NoticeAssigned, "event-2"))
	w.watch = api.NewWaitingWatch(w.deps)
	w.check(t, 2)

	assert.Equal(t, []string{mentionTitle, assignedTitle}, w.sender.sent())
}

func TestNoticeWatch_ALineThatLeavesAndReturnsIsNotToldAgainButANewMentionIs(t *testing.T) {
	t.Parallel()
	w := newWatchedNotices(t)
	w.check(t, 1)
	first := []dashboard.ForgeNotice{w.notice(1, dashboard.NoticeMention, "event-1@100")}
	w.src.notices = first
	w.check(t, 1)

	w.src.notices = nil
	w.check(t, 1)
	// A cut timeline adds the thread's last change to the id.
	w.src.notices = []dashboard.ForgeNotice{w.notice(1, dashboard.NoticeMention, "event-1@200")}
	w.check(t, 1)
	assert.Equal(t, []string{mentionTitle}, w.sender.sent())

	w.src.notices = []dashboard.ForgeNotice{w.notice(1, dashboard.NoticeMention, "event-9")}
	w.check(t, 1)
	assert.Equal(t, []string{mentionTitle, mentionTitle}, w.sender.sent())
}

func TestNoticeWatch_IgnoredAndHiddenOnesAreQuiet(t *testing.T) {
	t.Parallel()

	t.Run("ignored", func(t *testing.T) {
		t.Parallel()
		w := newWatchedNotices(t)
		w.check(t, 1)
		require.NoError(t, w.store.IgnoreRepo(t.Context(), "forgejo", "o/r", false, true))
		w.src.notices = []dashboard.ForgeNotice{w.notice(1, dashboard.NoticeMention, "event-1")}
		w.check(t, 2)

		assert.Empty(t, w.sender.sent())
	})

	t.Run("hidden", func(t *testing.T) {
		t.Parallel()
		w := newWatchedNotices(t)
		w.check(t, 1)
		require.NoError(t, w.store.HideNeedsYou(t.Context(), []settings.HiddenItem{
			{Kind: settings.HiddenNotification, Forge: "forgejo", FullName: "o/r", ID: "event-1"},
		}, time.Time{}))
		w.src.notices = []dashboard.ForgeNotice{w.notice(1, dashboard.NoticeMention, "event-1")}
		w.check(t, 2)

		assert.Empty(t, w.sender.sent())
	})
}

func TestNoticeWatch_SwitchedOffItReadsNothingAndStartsQuietAgain(t *testing.T) {
	t.Parallel()
	w := newWatchedNotices(t)
	w.check(t, 1)
	cfg, err := w.push.Config(t.Context())
	require.NoError(t, err)
	off := cfg.Events
	off.MentionedOrAssigned = false
	require.NoError(t, w.push.SetPreferences(t.Context(), off))
	reads := w.src.reads.Load()
	w.src.notices = []dashboard.ForgeNotice{w.notice(1, dashboard.NoticeMention, "event-1")}

	w.check(t, 2)
	assert.Equal(t, reads, w.src.reads.Load())

	require.NoError(t, w.push.SetPreferences(t.Context(), cfg.Events))
	w.check(t, 2)
	assert.Empty(t, w.sender.sent())
}

// Forgejo names an old event again once a thread turns unread, or once a newer
// cause is taken back.
func TestNoticeWatch_ACauseOlderThanTheLastCheckIsQuiet(t *testing.T) {
	t.Parallel()
	w := newWatchedNotices(t)
	w.check(t, 1)

	old := w.notice(1, dashboard.NoticeAssigned, "event-1")
	old.At = old.At.Add(-24 * time.Hour)
	w.src.notices = []dashboard.ForgeNotice{old}
	w.check(t, 2)
	assert.Empty(t, w.sender.sent())

	w.src.notices = []dashboard.ForgeNotice{old, w.notice(2, dashboard.NoticeMention, "event-2")}
	w.check(t, 2)
	assert.Equal(t, []string{mentionTitle}, w.sender.sent())
}

// The forge's clock and ours differ, and its list can lag an event.
func TestNoticeWatch_ACauseAFewMinutesBeforeTheLastCheckIsStillTold(t *testing.T) {
	t.Parallel()
	w := newWatchedNotices(t)
	w.check(t, 1)

	n := w.notice(1, dashboard.NoticeMention, "event-1")
	n.At = n.At.Add(-2 * time.Minute)
	w.src.notices = []dashboard.ForgeNotice{n}
	w.check(t, 1)

	assert.Equal(t, []string{mentionTitle}, w.sender.sent())
}
