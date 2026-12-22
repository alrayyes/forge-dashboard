package dashboard_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// scriptedRunners answers each repository with what was last set for it.
type scriptedRunners struct {
	mu    sync.Mutex
	set   map[string][]dashboard.Runner
	err   error
	calls int
	// orgUnknown makes a read answer its runners with the error a reader gives
	// where it could not list the organization's.
	orgUnknown bool
}

func (s *scriptedRunners) ReadRunners(_ context.Context, owner, name string) ([]dashboard.Runner, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls++
	if s.orgUnknown {
		return s.set[owner+"/"+name], dashboard.ErrOrgRunnersUnknown
	}
	if s.err != nil {
		return nil, s.err
	}

	return s.set[owner+"/"+name], nil
}

func (s *scriptedRunners) put(runners ...dashboard.Runner) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.set == nil {
		s.set = map[string][]dashboard.Runner{}
	}
	s.set["o/r"] = runners
}

func (s *scriptedRunners) asked() int {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.calls
}

func newWatch(start time.Time) (*dashboard.RunnerWatch, *time.Time) {
	now := start
	w := &dashboard.RunnerWatch{Now: func() time.Time { return now }}

	return w, &now
}

var runnerT0 = time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)

func runnerPage(repo string) string {
	return "https://forge.example/" + repo + "/settings/actions/runners"
}

func readRunners(w *dashboard.RunnerWatch, r dashboard.RunnerReader) []dashboard.OfflineRunner {
	return w.Read(context.Background(), r, dashboard.ForgeGitHub, []string{"o/r"}, runnerPage)
}

func TestRunnerWatch_OneOfflineReadSaysNothing(t *testing.T) {
	t.Parallel()
	w, _ := newWatch(runnerT0)
	r := &scriptedRunners{}
	r.put(dashboard.Runner{ID: "1", Name: "demo-runner-1"})

	assert.Empty(t, readRunners(w, r))
}

func TestRunnerWatch_TwoOfflineReadsInARowNameItAndSinceWhenFirstSeen(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	r.put(dashboard.Runner{ID: "1", Name: "demo-runner-1"})
	readRunners(w, r)

	*now = runnerT0.Add(3 * time.Hour)
	got := readRunners(w, r)

	require.Len(t, got, 1)
	assert.Equal(t, "demo-runner-1", got[0].Name)
	assert.Equal(t, runnerT0, got[0].OfflineSince)
	assert.Equal(t, "o/r", got[0].Repo)
	assert.Equal(t, dashboard.ForgeGitHub, got[0].Forge)
	assert.Equal(t, runnerPage("o/r"), got[0].URL)
}

func TestRunnerWatch_AnEphemeralRunnerNeverWarns(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	r.put(dashboard.Runner{ID: "1", Name: "once", Ephemeral: true})
	readRunners(w, r)
	*now = runnerT0.Add(time.Hour)

	assert.Empty(t, readRunners(w, r))
}

func TestRunnerWatch_ARunnerBackOnlineLeavesAndStartsOverWhenItDropsAgain(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	off := dashboard.Runner{ID: "1", Name: "a"}
	r.put(off)
	readRunners(w, r)
	*now = runnerT0.Add(time.Hour)
	require.Len(t, readRunners(w, r), 1)

	*now = runnerT0.Add(2 * time.Hour)
	r.put(dashboard.Runner{ID: "1", Name: "a", Online: true})
	assert.Empty(t, readRunners(w, r))

	*now = runnerT0.Add(3 * time.Hour)
	r.put(off)
	assert.Empty(t, readRunners(w, r), "one offline read again is not two in a row")
}

func TestRunnerWatch_ReadsWithinAMinuteShareOneAnswerFromTheForge(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	r.put(dashboard.Runner{ID: "1", Name: "a"})

	readRunners(w, r)
	*now = runnerT0.Add(10 * time.Second)
	readRunners(w, r)

	assert.Equal(t, 1, r.asked())
	assert.Empty(t, readRunners(w, r), "a repeat of one read is not a second read")
}

func TestRunnerWatch_AFailedReadKeepsWhatWasSeen(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	r.put(dashboard.Runner{ID: "1", Name: "a"})
	readRunners(w, r)
	*now = runnerT0.Add(time.Hour)
	require.Len(t, readRunners(w, r), 1)

	r.err = errors.New("read runners")
	*now = runnerT0.Add(2 * time.Hour)

	assert.Len(t, readRunners(w, r), 1)
}

func TestRunnerWatch_TheOneSeenOfflineLongestComesFirst(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	r.put(dashboard.Runner{ID: "2", Name: "newer"})
	readRunners(w, r)
	*now = runnerT0.Add(time.Hour)
	r.put(dashboard.Runner{ID: "1", Name: "older"}, dashboard.Runner{ID: "2", Name: "newer"})
	readRunners(w, r)
	*now = runnerT0.Add(2 * time.Hour)

	got := readRunners(w, r)

	require.Len(t, got, 2)
	assert.Equal(t, "newer", got[0].Name, "seen offline first, whatever the names say")
}

func TestRunnerWatch_ARefusedReadIsNotAskedAgainForAnHour(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{err: dashboard.ErrRunnersRefused}

	readRunners(w, r)
	*now = runnerT0.Add(59 * time.Minute)
	readRunners(w, r)

	assert.Equal(t, 1, r.asked())
}

func TestRunnerWatch_ARefusedReadIsAskedAgainAfterAnHour(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{err: dashboard.ErrRunnersRefused}

	readRunners(w, r)
	*now = runnerT0.Add(61 * time.Minute)
	readRunners(w, r)

	assert.Equal(t, 2, r.asked())
}

func TestRunnerWatch_ACancelledReadIsAskedAgainAtOnce(t *testing.T) {
	t.Parallel()
	w, _ := newWatch(runnerT0)
	r := &scriptedRunners{err: context.Canceled}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	w.Read(ctx, r, dashboard.ForgeGitHub, []string{"o/r"}, runnerPage)
	w.Read(context.Background(), r, dashboard.ForgeGitHub, []string{"o/r"}, runnerPage)

	assert.Equal(t, 2, r.asked())
}

func TestRunnerWatch_ARepositoryNoLongerFollowedIsForgotten(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	r.put(dashboard.Runner{ID: "1", Name: "a"})
	readRunners(w, r)
	*now = runnerT0.Add(2 * time.Minute)
	w.Read(context.Background(), r, dashboard.ForgeGitHub, nil, runnerPage)
	*now = runnerT0.Add(4 * time.Minute)

	assert.Empty(t, readRunners(w, r), "offline since the repository was followed again, one read only")
}

func TestRunnerWatch_SaysNoRunnerIsOnlineWhenEveryOneOfTheRepositorysIsOffline(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	r.put(dashboard.Runner{ID: "1", Name: "demo-runner-1"})
	readRunners(w, r)

	*now = runnerT0.Add(2 * time.Minute)
	got := readRunners(w, r)

	require.Len(t, got, 1)
	assert.True(t, got[0].NoRunnerOnline)
}

func TestRunnerWatch_AnotherRunnerOnlineMeansARunCanStillBeTaken(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	r.put(dashboard.Runner{ID: "1", Name: "demo-runner-1"}, dashboard.Runner{ID: "2", Name: "demo-runner-2", Online: true})
	readRunners(w, r)

	*now = runnerT0.Add(2 * time.Minute)
	got := readRunners(w, r)

	require.Len(t, got, 1)
	assert.False(t, got[0].NoRunnerOnline)
}

func TestRunnerWatch_ARunnerSeenOnlineOnceDoesNotHideTheNextReadFindingNone(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	off := dashboard.Runner{ID: "1", Name: "demo-runner-1"}
	r.put(off, dashboard.Runner{ID: "2", Name: "demo-runner-2", Online: true})
	readRunners(w, r)
	*now = runnerT0.Add(2 * time.Minute)
	require.False(t, readRunners(w, r)[0].NoRunnerOnline)

	r.put(off)
	*now = runnerT0.Add(4 * time.Minute)
	got := readRunners(w, r)

	require.Len(t, got, 1)
	assert.True(t, got[0].NoRunnerOnline, "the flag is the last read's, never an earlier one's")
}

func TestRunnerWatch_AnOrganizationRunnerOnlineMeansARunCanStillBeTaken(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{}
	r.put(dashboard.Runner{ID: "1", Name: "demo-runner-1"}, dashboard.Runner{ID: "9", Name: "org-runner", Online: true})
	readRunners(w, r)

	*now = runnerT0.Add(2 * time.Minute)
	got := readRunners(w, r)

	require.Len(t, got, 1)
	assert.Equal(t, "demo-runner-1", got[0].Name, "only the repository's own offline runner is named")
	assert.False(t, got[0].NoRunnerOnline)
}

func TestRunnerWatch_SaysNothingOfRunnersWhereTheOrganizationsCannotBeListed(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{orgUnknown: true}
	r.put(dashboard.Runner{ID: "1", Name: "demo-runner-1"})
	readRunners(w, r)

	*now = runnerT0.Add(2 * time.Minute)
	got := readRunners(w, r)

	require.Len(t, got, 1, "the repository's own offline runner is still named")
	assert.False(t, got[0].NoRunnerOnline, "no guess that nothing else could take a run")
}

func TestRunnerWatch_AnOrganizationListedAgainStopsBeingUnknown(t *testing.T) {
	t.Parallel()
	w, now := newWatch(runnerT0)
	r := &scriptedRunners{orgUnknown: true}
	r.put(dashboard.Runner{ID: "1", Name: "demo-runner-1"})
	readRunners(w, r)
	*now = runnerT0.Add(2 * time.Minute)
	readRunners(w, r)

	r.orgUnknown = false
	*now = runnerT0.Add(4 * time.Minute)
	got := readRunners(w, r)

	require.Len(t, got, 1)
	assert.True(t, got[0].NoRunnerOnline)
}
