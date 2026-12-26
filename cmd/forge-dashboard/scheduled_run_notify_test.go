package main

import (
	"context"
	"database/sql"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

func newScheduledStore(t *testing.T) *settings.Store {
	t.Helper()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "app.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	cipher, err := settings.NewCipher("MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE=")
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))

	return store
}

type scheduledSpy struct{ got chan dashboard.ScheduledRun }

func (s scheduledSpy) ScheduledRunFailed(_ context.Context, run dashboard.ScheduledRun) { s.got <- run }

func nightly(id int64, failed bool, day int) dashboard.ScheduledRun {
	return dashboard.ScheduledRun{
		Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal", Workflow: "nightly.yml", RunID: id, Failed: failed,
		FinishedAt: time.Date(2026, 12, 20+day, 2, 0, 0, 0, time.UTC),
	}
}

// told is how many notices have been sent once spy has been quiet for a while.
func told(spy scheduledSpy) int {
	n := 0
	for {
		select {
		case <-spy.got:
			n++
		case <-time.After(200 * time.Millisecond):
			return n
		}
	}
}

func record(t *testing.T, to dashboard.ScheduledRunRecorder, runs ...dashboard.ScheduledRun) {
	t.Helper()
	for _, run := range runs {
		require.NoError(t, to.RecordScheduledRun(t.Context(), run))
	}
}

func scheduledNotify(t *testing.T) (*settings.Store, scheduledSpy, dashboard.ScheduledRunRecorder) {
	t.Helper()
	store := newScheduledStore(t)
	spy := scheduledSpy{got: make(chan dashboard.ScheduledRun, 16)}

	return store, spy, newScheduledRunNotify(store, spy)
}

func TestScheduledRunNotify_TellsOncePerStreakAcrossRestarts(t *testing.T) {
	t.Parallel()
	store, spy, notify := scheduledNotify(t)

	record(t, notify, nightly(1, true, 0), nightly(2, true, 1))
	assert.Equal(t, 1, told(spy))

	restarted := newScheduledRunNotify(store, spy)
	record(t, restarted, nightly(3, true, 2))
	assert.Zero(t, told(spy), "the streak was told before the restart")

	record(t, restarted, nightly(4, false, 3), nightly(5, true, 4))
	assert.Equal(t, 1, told(spy), "a new streak")
}

func TestScheduledRunNotify_AHiddenStreakIsNotTold(t *testing.T) {
	t.Parallel()
	store, spy, notify := scheduledNotify(t)
	run := nightly(1, true, 0)
	run.FailingSince = run.FinishedAt
	require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{{
		Kind: settings.HiddenScheduledFailure, Forge: "github", FullName: run.Repo, ID: run.HideID(),
	}}, time.Time{}))

	record(t, notify, run)

	assert.Zero(t, told(spy))
}

// A repository ignored for pull requests has no row, so it has no line either.
func TestScheduledRunNotify_AnIgnoredRepositoryIsNotTold(t *testing.T) {
	t.Parallel()
	store, spy, notify := scheduledNotify(t)
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "demo-lab/portal", true, false))

	record(t, notify, nightly(1, true, 0))

	assert.Zero(t, told(spy))
}

type heldScheduledSpy struct {
	release chan struct{}
	got     chan string
}

func (s heldScheduledSpy) ScheduledRunFailed(_ context.Context, run dashboard.ScheduledRun) {
	<-s.release
	s.got <- run.Workflow
}

// A streak is claimed before it is sent, so a notice that found no room would
// be lost for good.
func TestScheduledRunNotify_MoreFailuresThanSendSlotsAreAllTold(t *testing.T) {
	t.Parallel()
	spy := heldScheduledSpy{release: make(chan struct{}), got: make(chan string, 2*maxNotifySends)}
	notify := newScheduledRunNotify(newScheduledStore(t), spy)
	want := make([]string, 0, maxNotifySends+3)
	for i := range maxNotifySends + 3 {
		run := nightly(1, true, 0)
		run.Workflow = fmt.Sprintf("nightly-%02d.yml", i)
		want = append(want, run.Workflow)
		record(t, notify, run)
	}

	close(spy.release)

	require.Eventually(t, func() bool { return len(spy.got) == len(want) }, 5*time.Second, 10*time.Millisecond)
	told := make([]string, 0, len(want))
	for range want {
		told = append(told, <-spy.got)
	}
	assert.ElementsMatch(t, want, told)
}
