package api_test

import (
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// openMilestoneCount is countsByKind.milestones.total, and whether the
// response says it at all.
func openMilestoneCount(board map[string]any) (float64, bool) {
	counts, _ := board["countsByKind"].(map[string]any)
	milestones, ok := counts["milestones"].(map[string]any)
	if !ok {
		return 0, false
	}
	total, ok := milestones["total"].(float64)

	return total, ok
}

func TestDashboard_CountsTheOpenMilestonesItHolds(t *testing.T) {
	t.Parallel()

	srvURL, cookie, source := milestoneListServer(t)

	milestoneEvent(t, srvURL, "created", "open")
	two, _ := openMilestoneCount(fetchDashboardWith(t, srvURL, cookie, ""))
	milestoneEvent(t, srvURL, "closed", "closed")
	one, _ := openMilestoneCount(fetchDashboardWith(t, srvURL, cookie, ""))

	assert.InDelta(t, 2, two, 0)
	assert.InDelta(t, 1, one, 0)
	assert.Equal(t, int64(1), source.milestoneReads.Load(), "counting reads no forge")
}

func TestDashboard_LeavesAnIgnoredRepositoryOutOfTheMilestoneCount(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := milestoneListServer(t)
	stored, _ := testSettingsStores.Load(srvURL)
	require.NoError(t, stored.(*settingspkg.Store).IgnoreRepo(t.Context(), "github", "o/r", true, false))

	total, said := openMilestoneCount(fetchDashboardWith(t, srvURL, cookie, ""))

	assert.True(t, said)
	assert.InDelta(t, 0, total, 0)
}

func TestDashboard_SaysNoMilestoneCountBeforeAnyIsRead(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, &milestoneListSource{})

	_, said := openMilestoneCount(fetchDashboardWith(t, srvURL, cookie, ""))

	assert.False(t, said)
}

func TestDashboardStream_SendsAMilestoneChange(t *testing.T) {
	t.Parallel()

	srvURL, cookie, _ := milestoneListServer(t)
	next := republishFixture{srv: &httptest.Server{URL: srvURL}, cookie: cookie}.openStream(t)

	milestoneEvent(t, srvURL, "created", "open")

	board := next(func(held map[string]any) bool {
		total, _ := openMilestoneCount(held)

		return total == 2
	})
	total, _ := openMilestoneCount(board)
	assert.InDelta(t, 2, total, 0)
}

func TestDashboardStream_SendsTheCountOnceMilestonesAreRead(t *testing.T) {
	t.Parallel()

	source := &milestoneListSource{release: make(chan struct{})}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, readingMilestones)
	require.Equal(t, 0, int(source.milestoneReads.Load()))
	_, said := openMilestoneCount(fetchDashboardWith(t, srvURL, cookie, ""))
	require.False(t, said)
	next := republishFixture{srv: &httptest.Server{URL: srvURL}, cookie: cookie}.openStream(t)

	close(source.release)

	board := next(func(held map[string]any) bool {
		_, said := openMilestoneCount(held)

		return said
	})
	total, _ := openMilestoneCount(board)
	assert.InDelta(t, 1, total, 0)
}
