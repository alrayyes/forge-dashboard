package dashboard

import (
	"context"
	"errors"
	"maps"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type memoryFactStore struct {
	rows    map[string]map[FactKind]FactCount
	loadErr error
}

func (m *memoryFactStore) LoadFactCounts(_ context.Context, forge Forge, credential string) ([]FactCount, error) {
	if m.loadErr != nil {
		return nil, m.loadErr
	}

	return slices.Collect(maps.Values(m.rows[string(forge)+" "+credential])), nil
}

func (m *memoryFactStore) SaveFactCount(_ context.Context, forge Forge, credential string, c FactCount) error {
	if m.rows == nil {
		m.rows = map[string]map[FactKind]FactCount{}
	}
	key := string(forge) + " " + credential
	if m.rows[key] == nil {
		m.rows[key] = map[FactKind]FactCount{}
	}
	m.rows[key][c.Kind] = c

	return nil
}

type connectedSource struct{ credential string }

func (connectedSource) Forge() Forge              { return ForgeGitHub }
func (s connectedSource) CredentialLabel() string { return s.credential }
func (connectedSource) Fetch(context.Context) Result {
	return Result{Health: ForgeHealth{Forge: ForgeGitHub}}
}

// started is the Aggregator of a process that just started on store.
func started(store FactCountStore, credential string, at time.Time) *Aggregator {
	return NewAggregator([]Source{connectedSource{credential}}, withComparisonLog(newComparisonLog(at, store)))
}

// agreeingChecks has a compare n check facts, each agreeing.
func agreeingChecks(a *Aggregator, n int) {
	for i := range n {
		f := checkFact(func(f *CheckFact) { f.RunID = int64(i + 1); f.Status = CheckStatusInProgress })
		a.checkFacts.record(f, t0)
		a.checkFacts.compare(f.Forge, f.Repo, f.Commit,
			[]Check{{Name: f.Name, RunID: f.RunID, RunAttempt: 1, Status: CheckStatusInProgress}}, t0.Add(time.Minute), t0.Add(time.Minute))
	}
}

func pushHeads(a *Aggregator, n int, differs bool) {
	for range n {
		a.recordComparisons([]Comparison{comparison(FactPush, ItemPullRequest, differs)})
	}
	a.comparisons.flush()
}

func TestFactCounts_CountsAndTrustSurviveARestart(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	before := started(store, "token:a", t0)
	agreeingChecks(before, trustedAgreements)
	pushHeads(before, 3, false)

	after := started(store, "token:a", t0.Add(time.Hour))

	assert.True(t, after.checkFacts.trusted(ForgeGitHub))
	assert.Equal(t, FactComparisonCount{Agreed: 3}, after.FactComparisons(ForgeGitHub, factPushHead))
	assert.Equal(t, before.FactReport(), after.FactReport(), "counting began when it first did")
}

func TestFactCounts_ARecordedDifferenceStillBlocksTrustAfterARestart(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	pushHeads(started(store, "token:a", t0), 1, true)

	after := started(store, "token:a", t0)
	pushHeads(after, trustedAgreements, false)

	assert.False(t, after.comparisons.trusted(ForgeGitHub))
	require.NotEmpty(t, after.FactReport().Comparisons)
	assert.Equal(t, []FieldDifference{{"head commit", 1}}, after.FactReport().Comparisons[0].DifferedFields)
}

func TestFactCounts_AnotherConnectionStartsFromZero(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	agreeingChecks(started(store, "token:a", t0), trustedAgreements)

	replaced := started(store, "token:b", t0)
	removed := NewAggregator(nil, withComparisonLog(newComparisonLog(t0, store)))

	assert.False(t, replaced.checkFacts.trusted(ForgeGitHub))
	assert.Empty(t, replaced.FactReport().Comparisons)
	assert.Empty(t, removed.FactReport().Comparisons)
}

func TestFactCounts_AKindComparedByAnotherRuleStartsFromZero(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	before := started(store, "token:a", t0)
	agreeingChecks(before, trustedAgreements)
	pushHeads(before, trustedAgreements, false)

	log := newComparisonLog(t0, store)
	log.revisions = map[FactKind]int{FactPush: 1}
	after := NewAggregator([]Source{connectedSource{"token:a"}}, withComparisonLog(log))

	assert.True(t, after.checkFacts.trusted(ForgeGitHub), "checks are compared as before")
	assert.False(t, after.comparisons.trusted(ForgeGitHub), "a subset of pushes starts over with them")
	assert.Equal(t, FactComparisonCount{}, after.FactComparisons(ForgeGitHub, FactPush))
}

// Forgejo's push counts held differences made before a newer push was taken
// back and before a read at the old commit counted as nothing (#8317, #8581).
// Proof allows none, so those counts are not used. GitHub's stand (#8234).
func TestFactCounts_ForgejoPushesComparedByTheOldRulesStartFromZero(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	old := FactCount{Agreed: trustedAgreements, Differed: 1, Since: t0}
	for _, forge := range []Forge{ForgeForgejo, ForgeGitHub} {
		for _, kind := range []FactKind{FactPush, factPushHead, factPushBase} {
			old.Kind = kind
			require.NoError(t, store.SaveFactCount(t.Context(), forge, "token:a", old))
		}
	}

	log := newComparisonLog(t0, store)
	log.use(t.Context(), map[Forge]string{ForgeForgejo: "token:a", ForgeGitHub: "token:a"})

	for _, kind := range []FactKind{FactPush, factPushHead, factPushBase} {
		assert.Equal(t, FactComparisonCount{}, log.count(ForgeForgejo, kind), kind)
		assert.Equal(t, FactComparisonCount{Agreed: trustedAgreements, Differed: 1}, log.count(ForgeGitHub, kind), kind)
	}
}

func TestFactCounts_AnUnreadableStoreIsNotOverwritten(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	pushHeads(started(store, "token:a", t0), 1, true)
	store.loadErr = errors.New("busy")
	pushHeads(started(store, "token:a", t0), 1, false)
	store.loadErr = nil

	assert.Equal(t, FactComparisonCount{Differed: 1}, started(store, "token:a", t0).FactComparisons(ForgeGitHub, factPushHead))
}

func TestService_FactCountsFollowTheConnection(t *testing.T) {
	t.Parallel()
	s := NewService(time.Hour)
	s.SetFactCountStore(&memoryFactStore{})
	t.Cleanup(s.Stop)
	s.Ensure(t.Context(), []Source{connectedSource{"token:a"}})
	old := s.aggregator()
	pushHeads(old, 2, false)

	s.Ensure(t.Context(), []Source{connectedSource{"token:a"}})
	assert.Equal(t, FactComparisonCount{Agreed: 2}, s.aggregator().FactComparisons(ForgeGitHub, factPushHead))

	s.Ensure(t.Context(), []Source{connectedSource{"token:b"}})
	pushHeads(old, 1, false) // a read that was still running

	assert.Empty(t, s.FactReport().Comparisons)
}

func TestFactCounts_AFailedLoadIsTriedAgain(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	pushHeads(started(store, "token:a", t0), 1, true)
	store.loadErr = errors.New("busy")
	log := newComparisonLog(t0, store)
	log.use(t.Context(), map[Forge]string{ForgeGitHub: "token:a"})
	store.loadErr = nil

	log.use(t.Context(), map[Forge]string{ForgeGitHub: "token:a"})

	assert.Equal(t, FactComparisonCount{Differed: 1}, log.count(ForgeGitHub, factPushHead))
}

// stuckFactStore holds every save until released.
type stuckFactStore struct {
	memoryFactStore
	saving, release chan struct{}
}

func (s *stuckFactStore) SaveFactCount(ctx context.Context, forge Forge, credential string, c FactCount) error {
	s.saving <- struct{}{}
	<-s.release

	return s.memoryFactStore.SaveFactCount(ctx, forge, credential, c)
}

type pushedToSource struct{ connectedSource }

func (pushedToSource) Fetch(context.Context) Result {
	return Result{
		Health: ForgeHealth{Forge: ForgeGitHub, Reachable: true},
		Repos:  []Repo{{Forge: ForgeGitHub, FullName: "o/a"}},
		PullRequests: []PullRequest{{
			Forge: ForgeGitHub, Repo: "o/a", Number: 1, HeadBranch: "feature", HeadSHA: factSHA,
		}},
	}
}

// answersWhileSaving runs counting until its save is stuck, then fails unless
// read still returns.
func answersWhileSaving(t *testing.T, store *stuckFactStore, counting, read func()) {
	t.Helper()
	counted, answered := make(chan struct{}), make(chan struct{})
	go func() { defer close(counted); counting() }()
	select {
	case <-store.saving:
	case <-time.After(5 * time.Second):
		require.FailNow(t, "nothing was saved")
	}
	go func() { defer close(answered); read() }()
	select {
	case <-answered:
	case <-time.After(5 * time.Second):
		assert.Fail(t, "a read waited for the save")
	}
	close(store.release)
	go func() {
		for range store.saving { // lets the other saves through
		}
	}()
	<-counted
	<-answered
	close(store.saving)
}

func TestFactCounts_ASlowSaveDoesNotHoldTheBoard(t *testing.T) {
	t.Parallel()
	push := Fact{Kind: FactPush, Forge: ForgeGitHub, Repo: "o/a", Branch: "feature", Commit: factSHA}
	prs := pushedToSource{}.Fetch(t.Context()).PullRequests
	for name, read := range map[string]func(*Aggregator){
		"a full refresh": func(a *Aggregator) { a.Refresh(context.Background()) },
		"a scoped refresh": func(a *Aggregator) {
			a.mergeRepo(context.Background(), ForgeGitHub, "o/a", a.currentSeq()+1, prs, nil, nil, true)
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			store := &stuckFactStore{saving: make(chan struct{}), release: make(chan struct{})}
			a := NewAggregator([]Source{pushedToSource{connectedSource{"token:a"}}},
				withComparisonLog(newComparisonLog(t0, store)))
			a.Refresh(t.Context())
			a.Report(push)

			answersWhileSaving(t, store, func() { read(a) }, func() { a.Get() })
		})
	}
}

func TestFactCounts_ASlowSaveDoesNotHoldTheCheckFacts(t *testing.T) {
	t.Parallel()
	store := &stuckFactStore{saving: make(chan struct{}), release: make(chan struct{})}
	a := started(store, "token:a", t0)

	answersWhileSaving(t, store, func() { agreeingChecks(a, 1) }, func() { a.CheckFacts() })
}

func TestFactCounts_AnUnreadForgeIsNotTrusted(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	pushHeads(started(store, "token:a", t0), 1, true)
	store.loadErr = errors.New("busy")

	a := started(store, "token:a", t0)
	pushHeads(a, trustedAgreements, false)
	agreeingChecks(a, trustedAgreements)

	assert.False(t, a.comparisons.trusted(ForgeGitHub))
	assert.False(t, a.checkFacts.trusted(ForgeGitHub))
}

func TestService_ARemovedForgesCountsAreNotWrittenBack(t *testing.T) {
	t.Parallel()
	store := &memoryFactStore{}
	s := NewService(time.Hour)
	s.SetFactCountStore(store)
	t.Cleanup(s.Stop)
	s.Ensure(t.Context(), []Source{connectedSource{"token:a"}})
	old := s.aggregator()
	pushHeads(old, 2, false)

	require.NoError(t, s.RemoveFactCounts(ForgeGitHub, func() error {
		old.recordComparisons([]Comparison{comparison(FactPush, ItemPullRequest, false)}) // counted, not yet saved
		clear(store.rows)

		return nil
	}))
	pushHeads(old, 1, false)

	assert.Empty(t, store.rows)
	assert.Empty(t, s.FactReport().Comparisons)
}

func TestService_AFailedRemovalKeepsTheCounts(t *testing.T) {
	t.Parallel()
	s := NewService(time.Hour)
	s.SetFactCountStore(&memoryFactStore{})
	t.Cleanup(s.Stop)
	s.Ensure(t.Context(), []Source{connectedSource{"token:a"}})

	pushHeads(s.aggregator(), 2, false)
	err := s.RemoveFactCounts(ForgeGitHub, func() error { return errors.New("busy") })

	require.Error(t, err)
	assert.Equal(t, FactComparisonCount{Agreed: 2}, s.aggregator().FactComparisons(ForgeGitHub, factPushHead))
}
