package dashboard_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type securityAlertLog struct {
	mu  sync.Mutex
	got []dashboard.SecurityAlert
}

func (l *securityAlertLog) RecordSecurityAlert(_ context.Context, a dashboard.SecurityAlert) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.got = append(l.got, a)
}

func (l *securityAlertLog) alerts() []dashboard.SecurityAlert {
	l.mu.Lock()
	defer l.mu.Unlock()

	return append([]dashboard.SecurityAlert(nil), l.got...)
}

// advisorySource answers every full read with one repo whose default branch
// carries whatever advisories were set last.
type advisorySource struct {
	mu         sync.Mutex
	advisories *dashboard.Advisories
	repos      []string
}

func (s *advisorySource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *advisorySource) set(a *dashboard.Advisories) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.advisories = a
}

func (s *advisorySource) Fetch(context.Context) dashboard.Result {
	s.mu.Lock()
	defer s.mu.Unlock()
	res := dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}}
	repos := s.repos
	if repos == nil {
		repos = []string{"o/a"}
	}
	for _, name := range repos {
		res.Repos = append(res.Repos, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: name})
		res.MainBranches = append(res.MainBranches, dashboard.MainBranch{
			Forge: dashboard.ForgeGitHub, FullName: name, Branch: "main", Status: dashboard.MainBranchPassed,
			Advisories: s.advisories,
		})
	}

	return res
}

// FetchRepo and FetchMainBranch make the source one a webhook can refresh a
// single repo of.
func (s *advisorySource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	return nil, nil, nil
}

func (s *advisorySource) FetchMainBranch(_ context.Context, _, _, fullName string) (dashboard.MainBranch, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return dashboard.MainBranch{
		Forge: dashboard.ForgeGitHub, FullName: fullName, Branch: "main", Status: dashboard.MainBranchPassed,
		Advisories: s.advisories,
	}, nil
}

func known(count int, highest dashboard.AdvisorySeverity) *dashboard.Advisories {
	return &dashboard.Advisories{State: dashboard.AdvisoriesKnown, Count: count, Highest: highest}
}

// alertBoard is a board that has finished its first refresh with start on o/a.
func alertBoard(t *testing.T, start *dashboard.Advisories) (*dashboard.Aggregator, *advisorySource, *securityAlertLog) {
	t.Helper()
	src := &advisorySource{advisories: start}
	log := &securityAlertLog{}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithSecurityAlertRecorder(log))
	agg.Refresh(t.Context())

	return agg, src, log
}

// A first read has nothing earlier to compare with, so the alerts already open
// after a start are not announced (#8043).
func TestAggregator_Refresh_FirstReadAnnouncesNoSecurityAlert(t *testing.T) {
	t.Parallel()
	_, _, log := alertBoard(t, known(3, dashboard.SeverityCritical))

	assert.Empty(t, log.alerts())
}

func TestAggregator_Refresh_RecordsAnAlertThatOpenedSinceTheLastRead(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, known(1, dashboard.SeverityMedium))

	src.set(known(2, dashboard.SeverityHigh))
	agg.Refresh(t.Context())

	got := log.alerts()
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.ForgeGitHub, got[0].Forge)
	assert.Equal(t, "o/a", got[0].Repo)
	assert.Equal(t, 1, got[0].New)
	assert.Equal(t, dashboard.SeverityHigh, got[0].Severity)
	assert.False(t, got[0].At.IsZero())
}

func TestAggregator_Refresh_AnAlertAlreadyOpenIsNoNewsOnTheNextRead(t *testing.T) {
	t.Parallel()
	agg, _, log := alertBoard(t, known(2, dashboard.SeverityHigh))

	agg.Refresh(t.Context())
	agg.Refresh(t.Context())

	assert.Empty(t, log.alerts())
}

func TestAggregator_Refresh_AnAlertThatClosedIsNoNews(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, known(2, dashboard.SeverityHigh))

	src.set(known(1, dashboard.SeverityHigh))
	agg.Refresh(t.Context())

	assert.Empty(t, log.alerts())
}

func TestAggregator_Refresh_SeveralNewAlertsAreOneRecordWithTheirNumber(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, known(1, dashboard.SeverityHigh))

	src.set(known(4, dashboard.SeverityHigh))
	agg.Refresh(t.Context())

	got := log.alerts()
	require.Len(t, got, 1)
	assert.Equal(t, 3, got[0].New)
}

// With the worst severity unchanged, a new alert is no worse than it, so the
// record says nothing of severity rather than guess.
func TestAggregator_Refresh_ANewAlertNoWorseThanTheOldWorstNamesNoSeverity(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, known(1, dashboard.SeverityHigh))

	src.set(known(2, dashboard.SeverityHigh))
	agg.Refresh(t.Context())

	got := log.alerts()
	require.Len(t, got, 1)
	assert.Empty(t, got[0].Severity)
}

// From none open, every open alert is new, so the worst one is exact.
func TestAggregator_Refresh_TheFirstAlertOnACleanRepoNamesItsSeverity(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, known(0, ""))

	src.set(known(1, dashboard.SeverityLow))
	agg.Refresh(t.Context())

	got := log.alerts()
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.SeverityLow, got[0].Severity)
	assert.Equal(t, 1, got[0].New)
}

// One closed and a worse one opened leaves the count alone, but is news.
func TestAggregator_Refresh_AWorseAlertAtTheSameCountIsNews(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, known(2, dashboard.SeverityLow))

	src.set(known(2, dashboard.SeverityCritical))
	agg.Refresh(t.Context())

	got := log.alerts()
	require.Len(t, got, 1)
	assert.Equal(t, 1, got[0].New)
	assert.Equal(t, dashboard.SeverityCritical, got[0].Severity)
}

// Fewer open but a worse worst means one opened while others closed.
func TestAggregator_Refresh_AWorseAlertAtALowerCountIsNews(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, known(3, dashboard.SeverityLow))

	src.set(known(1, dashboard.SeverityHigh))
	agg.Refresh(t.Context())

	got := log.alerts()
	require.Len(t, got, 1)
	assert.Equal(t, 1, got[0].New)
	assert.Equal(t, dashboard.SeverityHigh, got[0].Severity)
}

// A repo that could not be read is not a repo with none, and one that comes
// back is not a repo with new alerts.
func TestAggregator_Refresh_AnUnknownAnswerOnEitherSideIsNoNews(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, known(1, dashboard.SeverityHigh))

	src.set(&dashboard.Advisories{State: dashboard.AdvisoriesUnknown, Count: 5, Highest: dashboard.SeverityCritical})
	agg.Refresh(t.Context())
	assert.Empty(t, log.alerts(), "the answer after is unknown, whatever it carries")

	src.set(known(5, dashboard.SeverityCritical))
	agg.Refresh(t.Context())
	assert.Empty(t, log.alerts(), "the answer before was unknown")
}

// An unread row carries no count, which is not the same as a count of none:
// the first answer after it is not a rise.
func TestAggregator_Refresh_AnAnswerAfterAnUnreadRowIsNoNews(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, dashboard.UnknownAdvisories())

	src.set(known(3, dashboard.SeverityCritical))
	agg.Refresh(t.Context())

	assert.Empty(t, log.alerts())
}

func TestAggregator_Refresh_ARowWithNoAdvisoriesOnEitherSideIsNoNews(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, nil)

	src.set(known(2, dashboard.SeverityHigh))
	agg.Refresh(t.Context())
	src.set(nil)
	agg.Refresh(t.Context())

	assert.Empty(t, log.alerts())
}

// A count that covers only some dependencies is a floor. A lock file listing
// more packages makes it rise without any alert opening.
func TestAggregator_Refresh_AFloorThatChangedKindIsNoNews(t *testing.T) {
	t.Parallel()
	partial := known(0, "")
	partial.Partial = true
	agg, src, log := alertBoard(t, partial)

	src.set(known(2, dashboard.SeverityHigh))
	agg.Refresh(t.Context())
	whole := known(2, dashboard.SeverityHigh)
	whole.Partial = true
	src.set(whole)
	agg.Refresh(t.Context())
	src.set(known(4, dashboard.SeverityHigh))
	agg.Refresh(t.Context())

	assert.Empty(t, log.alerts())
}

func TestAggregator_Refresh_AGrowingFloorIsNews(t *testing.T) {
	t.Parallel()
	one := known(1, dashboard.SeverityLow)
	one.Partial = true
	agg, src, log := alertBoard(t, one)

	two := known(2, dashboard.SeverityLow)
	two.Partial = true
	src.set(two)
	agg.Refresh(t.Context())

	assert.Len(t, log.alerts(), 1)
}

// A repo the board only now tracks has no earlier row, so its alerts are not new.
func TestAggregator_Refresh_ARepoFirstSeenAnnouncesNoSecurityAlert(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, known(1, dashboard.SeverityHigh))

	src.repos = []string{"o/a", "o/b"}
	agg.Refresh(t.Context())

	assert.Empty(t, log.alerts())
}

func TestAggregator_Refresh_EachRepoWithNewAlertsIsItsOwnRecord(t *testing.T) {
	t.Parallel()
	src := &advisorySource{advisories: known(0, ""), repos: []string{"o/a", "o/b"}}
	log := &securityAlertLog{}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithSecurityAlertRecorder(log))
	agg.Refresh(t.Context())

	src.set(known(1, dashboard.SeverityHigh))
	agg.Refresh(t.Context())

	assert.Len(t, log.alerts(), 2)
}

// A webhook that refreshes one repo finds an alert that opened on it.
func TestAggregator_RefreshRepo_RecordsAnAlertThatOpened(t *testing.T) {
	t.Parallel()
	agg, src, log := alertBoard(t, known(1, dashboard.SeverityLow))

	src.set(known(2, dashboard.SeverityMedium))
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "a", "o/a"))

	got := log.alerts()
	require.Len(t, got, 1)
	assert.Equal(t, "o/a", got[0].Repo)
	assert.Equal(t, dashboard.SeverityMedium, got[0].Severity)
}

// A read that ran past its deadline and landed late is still a read.
func TestAggregator_ALateReadRecordsAnAlertThatOpened(t *testing.T) {
	t.Parallel()
	log := &securityAlertLog{}
	f := unreadLateFixture(dashboard.WithSecurityAlertRecorder(log))
	f.src.mains = []dashboard.MainBranch{{Forge: dashboard.ForgeForgejo, FullName: "o/r", Branch: "main", Advisories: known(1, dashboard.SeverityLow)}}
	f.agg.Refresh(t.Context())
	f.src.slow.Store(true)
	f.giveUp(t, func() { f.agg.Refresh(t.Context()) })
	require.Empty(t, log.alerts())

	late := f.src.rows(10)
	late.MainBranches[0].Advisories = known(2, dashboard.SeverityCritical)
	f.src.answer <- late

	require.Eventually(t, func() bool { return len(log.alerts()) == 1 }, 10*time.Second, time.Millisecond)
	got := log.alerts()[0]
	assert.Equal(t, "o/r", got.Repo)
	assert.Equal(t, dashboard.SeverityCritical, got.Severity)
}

// Without a recorder a new alert is no reason to fail.
func TestAggregator_ANewAlertWithNoRecorderIsIgnored(t *testing.T) {
	t.Parallel()
	src := &advisorySource{advisories: known(1, dashboard.SeverityLow)}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	src.set(known(2, dashboard.SeverityHigh))

	assert.NotPanics(t, func() { agg.Refresh(t.Context()) })
}

// The recorder a Service was given reaches the Aggregator it builds.
func TestService_SetSecurityAlertRecorder_ReachesTheAggregatorItBuilds(t *testing.T) {
	t.Parallel()
	log := &securityAlertLog{}
	src := &advisorySource{advisories: known(1, dashboard.SeverityLow)}
	svc := dashboard.NewService(time.Hour)
	t.Cleanup(svc.Stop)
	svc.SetSecurityAlertRecorder(log)
	svc.Ensure(t.Context(), []dashboard.Source{src})
	require.Eventually(t, func() bool { return len(svc.Get().MainBranches) == 1 }, 5*time.Second, 5*time.Millisecond)

	src.set(known(2, dashboard.SeverityHigh))
	require.True(t, svc.RefreshNow(t.Context()))

	require.Eventually(t, func() bool { return len(log.alerts()) == 1 }, 5*time.Second, 5*time.Millisecond)
	assert.Equal(t, dashboard.SeverityHigh, log.alerts()[0].Severity)
}
