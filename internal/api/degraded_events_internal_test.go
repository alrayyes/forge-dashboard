package api

import (
	"context"
	"database/sql"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type keptDegraded struct{ got []serverevent.Event }

func (k *keptDegraded) Record(_ context.Context, e serverevent.Event) error {
	k.got = append(k.got, e)

	return nil
}

func closedStore(t *testing.T) *settings.Store {
	t.Helper()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "app.db")))
	require.NoError(t, err)
	require.NoError(t, db.Close())

	return settings.NewStore(db, nil)
}

func TestLoadBoardSettings_EveryFailedReadIsADegradedEventOfItsOwn(t *testing.T) {
	t.Parallel()

	sink := &keptDegraded{}
	deps := Deps{SettingsStore: closedStore(t), degraded: newDegradedEvents(sink, time.Now)}

	loadBoardSettings(t.Context(), deps)
	loadIssueFilter(t.Context(), deps)
	openMilestoneCount(t.Context(), deps, dashboard.Snapshot{}, nil)

	subjects := make([]string, 0, len(sink.got))
	for _, e := range sink.got {
		subjects = append(subjects, e.Subject)
	}
	assert.ElementsMatch(t, []string{
		"webhook_deliveries", "ignored_repos", "auto_update_branch_repos", "rebase_bots_repos",
		"pull_request_auto_update", "queued_actions", "auto_merge_intents", "hidden_pull_requests", "hidden_needs_you",
		"issue_settings", "milestones", "page_auto_update",
	}, subjects)
}

// A caller that went away cut its own reads off: nothing was wrong.
func TestDegradedEvents_ACancelledReadIsNotRecorded(t *testing.T) {
	t.Parallel()

	sink := &keptDegraded{}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	newDegradedEvents(sink, time.Now).record(ctx, degradedIgnoredRepos, fmt.Errorf("load: %w", context.Canceled))

	assert.Empty(t, sink.got)
}

func TestDegradedEvents_ADeadlineIsATimeout(t *testing.T) {
	t.Parallel()

	sink := &keptDegraded{}

	newDegradedEvents(sink, time.Now).record(t.Context(), degradedIgnoredRepos, fmt.Errorf("load: %w", context.DeadlineExceeded))

	require.Len(t, sink.got, 1)
	assert.Equal(t, "timeout", sink.got[0].Code)
}

func TestDegradedEvents_WithNoRecorderNothingPanics(t *testing.T) {
	t.Parallel()

	assert.NotPanics(t, func() {
		newDegradedEvents(nil, time.Now).record(t.Context(), degradedIgnoredRepos, context.DeadlineExceeded)
	})
}
