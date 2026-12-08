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
	assert.Equal(t, []FieldDifference{{"commit", 1}}, after.FactReport().Comparisons[0].DifferedFields)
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
