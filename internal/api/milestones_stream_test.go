package api_test

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const milestonesEventName = "milestones"

func TestDashboardStream_AMilestoneDeliverySaysMilestonesOnlyWhenItChangesTheList(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := milestoneListServer(t)
	stream := openNeedsYouStream(t, srvURL, cookie)

	milestoneEvent(t, srvURL, "created", "open")
	assert.True(t, stream.saidNamed(milestonesEventName), "a new milestone")

	milestoneEvent(t, srvURL, "edited", "open")
	assert.False(t, stream.saidNamed(milestonesEventName), "a delivery that says what is stored")

	milestoneEvent(t, srvURL, "closed", "closed")
	assert.True(t, stream.saidNamed(milestonesEventName), "a closed milestone")

	milestoneEvent(t, srvURL, "deleted", "closed")
	assert.True(t, stream.saidNamed(milestonesEventName), "a deleted milestone")
}

// countingMilestoneSource is milestoneListSource whose milestone has one more
// closed issue once moved is set.
type countingMilestoneSource struct {
	milestoneListSource

	moved atomic.Bool
}

func (s *countingMilestoneSource) ListMilestones(ctx context.Context, owner, name string) ([]dashboard.RepoMilestone, error) {
	list, err := s.milestoneListSource.ListMilestones(ctx, owner, name)
	for i := range list {
		if s.moved.Load() {
			list[i].ClosedCount++
		}
	}

	return list, err
}

func TestDashboardStream_AnIssueDeliverySaysMilestonesWhenTheRereadFindsOtherCounts(t *testing.T) {
	t.Parallel()

	source := &countingMilestoneSource{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, readingMilestones)
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	require.Eventually(t, func() bool {
		return len(listMilestonesOver(t, srvURL, cookie, "").Milestones) == 1
	}, pollBudget, 10*time.Millisecond)
	stream := openNeedsYouStream(t, srvURL, cookie)
	stored, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)
	store, ok := stored.(*settingspkg.Store)
	require.True(t, ok)
	token, secret, err := store.EnsureWebhookCredentials(t.Context())
	require.NoError(t, err)
	issueClosed := func() {
		// Past the gap, so the stale list is read at once.
		backdateMilestoneRead(t, srvURL, dashboard.ForgeGitHub, 2*dashboard.MilestoneStaleGap)
		reads := source.milestoneReads.Load()
		deliverEvent(t, srvURL, token, secret, "issues",
			`{"action":"closed","issue":{"number":5,"title":"Demo","state":"closed","html_url":"https://x/issues/5"},`+
				`"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`)
		require.Eventually(t, func() bool { return source.milestoneReads.Load() > reads }, pollBudget, 10*time.Millisecond)
	}

	issueClosed()
	assert.False(t, stream.saidNamed(milestonesEventName), "a re-read that found the same counts")

	source.moved.Store(true)
	issueClosed()
	assert.True(t, stream.saidNamed(milestonesEventName), "a re-read that found other counts")
}

func TestDashboardStream_ClosingAndReopeningAMilestoneSaysMilestones(t *testing.T) {
	t.Parallel()

	srvURL, cookie := milestoneStateServer(t, &milestoneStateSource{})
	stream := openNeedsYouStream(t, srvURL, cookie)

	status, _ := postMilestone(t, srvURL, cookie, "close", milestoneBody)
	require.Equal(t, http.StatusNoContent, status)
	assert.True(t, stream.saidNamed(milestonesEventName), "closed")

	status, _ = postMilestone(t, srvURL, cookie, "reopen", milestoneBody)
	require.Equal(t, http.StatusNoContent, status)
	assert.True(t, stream.saidNamed(milestonesEventName), "reopened")
}

func TestDashboardStream_AForgejoVisitReadThatFindsAChangeSaysMilestones(t *testing.T) {
	t.Parallel()

	srvURL, cookie, source := forgejoMilestoneServer(t)
	stream := openNeedsYouStream(t, srvURL, cookie)

	backdateMilestoneRead(t, srvURL, dashboard.ForgeForgejo, 5*time.Minute)
	listMilestonesOver(t, srvURL, cookie, "")
	assert.False(t, stream.saidNamed(milestonesEventName), "a read that found nothing new")

	source.closed.Store(true)
	backdateMilestoneRead(t, srvURL, dashboard.ForgeForgejo, 5*time.Minute)
	listMilestonesOver(t, srvURL, cookie, "")
	assert.True(t, stream.saidNamed(milestonesEventName), "a read that found it closed")
}

func TestDashboardStream_IgnoringARepositorySaysMilestones(t *testing.T) {
	t.Parallel()

	var store *settingspkg.Store
	var service *dashboard.Service
	source := &milestoneListSource{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, readingMilestones,
		func(d *api.Deps) { store, service = d.SettingsStore, d.Service })
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	require.Eventually(t, func() bool {
		return len(listMilestonesOver(t, srvURL, cookie, "").Milestones) == 1
	}, pollBudget, 10*time.Millisecond)
	stream := openNeedsYouStream(t, srvURL, cookie)

	require.NoError(t, store.IgnoreRepo(t.Context(), string(dashboard.ForgeGitHub), "o/r", true, false))
	service.Republish()

	assert.True(t, stream.saidNamed(milestonesEventName))
}

func TestDashboardStream_AnUnreadableIgnoredSettingSaysNoMilestones(t *testing.T) {
	t.Parallel()

	var store *settingspkg.Store
	var service *dashboard.Service
	source := &milestoneListSource{}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, readingMilestones,
		func(d *api.Deps) { store, service = d.SettingsStore, d.Service })
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	require.Eventually(t, func() bool {
		return len(listMilestonesOver(t, srvURL, cookie, "").Milestones) == 1
	}, pollBudget, 10*time.Millisecond)
	// Ignored, so reading it as nothing ignored would bring it back.
	require.NoError(t, store.IgnoreRepo(t.Context(), string(dashboard.ForgeGitHub), "o/r", true, false))
	stream := openNeedsYouStream(t, srvURL, cookie)
	stored, ok := testDatabases.Load(srvURL)
	require.True(t, ok)
	db, ok := stored.(*sql.DB)
	require.True(t, ok)

	_, err := db.ExecContext(t.Context(), `DROP TABLE ignored_repos`)
	require.NoError(t, err)
	service.Republish()

	assert.False(t, stream.saidNamed(milestonesEventName))
}

// failingMilestoneSource holds every read until release is closed, then fails it.
type failingMilestoneSource struct{ milestoneListSource }

func (s *failingMilestoneSource) ListMilestones(ctx context.Context, owner, name string) ([]dashboard.RepoMilestone, error) {
	if _, err := s.milestoneListSource.ListMilestones(ctx, owner, name); err != nil {
		return nil, err
	}

	return nil, errors.New("the forge says no")
}

// flakyMilestoneSource is a repository with no milestones, whose reads fail
// while broken is set.
type flakyMilestoneSource struct {
	milestoneListSource

	broken atomic.Bool
}

func (s *flakyMilestoneSource) ListMilestones(ctx context.Context, owner, name string) ([]dashboard.RepoMilestone, error) {
	if _, err := s.milestoneListSource.ListMilestones(ctx, owner, name); err != nil {
		return nil, err
	}
	if s.broken.Load() {
		return nil, errors.New("the forge says no")
	}

	return []dashboard.RepoMilestone{}, nil
}

func TestDashboardStream_AForgeTurningReadableOrNotSaysMilestones(t *testing.T) {
	t.Parallel()

	source := &flakyMilestoneSource{}
	source.broken.Store(true)
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, readingMilestones)
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	readable := func() bool {
		forges := listMilestonesOver(t, srvURL, cookie, "").Forges

		return len(forges) == 1 && forges[0].Readable
	}
	require.Eventually(t, func() bool {
		return !listMilestonesOver(t, srvURL, cookie, "").Filling && !readable()
	}, pollBudget, 10*time.Millisecond)
	stream := openNeedsYouStream(t, srvURL, cookie)
	stored, ok := testSettingsStores.Load(srvURL)
	require.True(t, ok)
	store, ok := stored.(*settingspkg.Store)
	require.True(t, ok)
	token, secret, err := store.EnsureWebhookCredentials(t.Context())
	require.NoError(t, err)
	// An issue delivery marks the list stale, so it is read again.
	issueClosed := func() {
		backdateMilestoneRead(t, srvURL, dashboard.ForgeGitHub, 2*dashboard.MilestoneStaleGap)
		reads := source.milestoneReads.Load()
		deliverEvent(t, srvURL, token, secret, "issues",
			`{"action":"closed","issue":{"number":5,"title":"Demo","state":"closed","html_url":"https://x/issues/5"},`+
				`"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`)
		require.Eventually(t, func() bool { return source.milestoneReads.Load() > reads }, pollBudget, 10*time.Millisecond)
	}

	source.broken.Store(false)
	issueClosed()
	assert.True(t, stream.saidNamed(milestonesEventName), "readable again, with nothing new")
	assert.True(t, readable())

	source.broken.Store(true)
	issueClosed()
	assert.True(t, stream.saidNamed(milestonesEventName), "no longer readable")
	assert.False(t, readable())
}

func TestDashboardStream_AFailedFirstReadThatEndsFillingSaysMilestones(t *testing.T) {
	t.Parallel()

	source := &failingMilestoneSource{}
	source.release = make(chan struct{})
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, readingMilestones)
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	require.True(t, listMilestonesOver(t, srvURL, cookie, "").Filling)
	stream := openNeedsYouStream(t, srvURL, cookie)

	close(source.release)

	assert.True(t, stream.saidNamed(milestonesEventName), "the list is no longer filling")
	assert.False(t, listMilestonesOver(t, srvURL, cookie, "").Filling)
}
