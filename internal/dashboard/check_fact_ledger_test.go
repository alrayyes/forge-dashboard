package dashboard_test

import (
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/require"
)

var t0 = time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)

func checkFact(mod func(*dashboard.CheckFact)) dashboard.CheckFact {
	f := dashboard.CheckFact{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Commit: "abc1234", Source: "workflow", Name: "test",
		RunID: 9, Attempt: 1, Status: dashboard.CheckStatusQueued,
	}
	if mod != nil {
		mod(&f)
	}

	return f
}

func read(mod func(*dashboard.Check)) dashboard.Check {
	c := dashboard.Check{Name: "test", RunID: 9, RunAttempt: 1, Status: dashboard.CheckStatusInProgress}
	if mod != nil {
		mod(&c)
	}

	return c
}

func runStart(mod func(*dashboard.RunStart)) dashboard.RunStart {
	s := dashboard.RunStart{Forge: dashboard.ForgeGitHub, Repo: "o/r", RunID: 9, Event: "pull_request"}
	if mod != nil {
		mod(&s)
	}

	return s
}

func statusFact(id int64, status dashboard.CheckStatus, conclusion dashboard.CheckConclusion) dashboard.CheckFact {
	return checkFact(func(f *dashboard.CheckFact) {
		f.Source, f.Name, f.RunID, f.Attempt = dashboard.CheckSourceStatus, "cover", 0, 0
		f.CheckID, f.Status, f.Conclusion = id, status, conclusion
	})
}

// ledger is an aggregator driven through its exported calls, with a clock the
// test sets. Each commit it is given is the head of a stored pull request of
// o/r, which is what a read of the checks is compared against.
type ledger struct {
	agg     *dashboard.Aggregator
	mu      sync.Mutex
	now     time.Time
	numbers map[string]int
}

func newLedger(t *testing.T, commits ...string) *ledger {
	t.Helper()

	l := &ledger{now: t0, numbers: map[string]int{}}
	var sources []dashboard.Source
	if len(commits) > 0 {
		var prs []dashboard.PullRequest
		for i, c := range commits {
			l.numbers[c] = i + 1
			prs = append(prs, dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: i + 1, HeadSHA: c})
		}
		sources = []dashboard.Source{newBotSource(prs...)}
	}
	l.agg = dashboard.NewAggregator(sources, dashboard.WithClock(l.clock))
	if len(sources) > 0 {
		l.agg.Refresh(t.Context())
		require.Len(t, l.agg.Get().PullRequests, len(commits))
	}

	return l
}

func (l *ledger) clock() time.Time {
	l.mu.Lock()
	defer l.mu.Unlock()

	return l.now
}

func (l *ledger) at(at time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.now = at
}

func (l *ledger) record(f dashboard.CheckFact, at time.Time) {
	l.at(at)
	l.agg.RecordCheckFacts([]dashboard.CheckFact{f})
}

func (l *ledger) start(s dashboard.RunStart, at time.Time) {
	l.at(at)
	l.agg.RecordRunStart(&s)
}

// fill records facts at at and returns what is held.
func (l *ledger) fill(facts []dashboard.CheckFact, at time.Time) []dashboard.CheckFact {
	for _, f := range facts {
		l.record(f, at)
	}

	return l.facts()
}

func (l *ledger) facts() []dashboard.CheckFact { return l.agg.CheckFacts() }

// compare sets the checks a read listed for commit against the facts held, as
// a read applied at at, and returns what that recorded.
func (l *ledger) compare(commit string, reads []dashboard.Check, began, at time.Time) []dashboard.CheckDisagreement {
	l.at(at)
	before := len(l.agg.CheckDisagreements())
	l.agg.CompareChecks(dashboard.ForgeGitHub, "o/r", l.numbers[commit], reads, began)
	all := l.agg.CheckDisagreements()
	if len(all) <= before {
		return nil
	}

	return all[before:]
}

// compareOne records f and compares r against it.
func (l *ledger) compareOne(f dashboard.CheckFact, r dashboard.Check, began time.Time) []dashboard.CheckDisagreement {
	l.record(f, t0)

	return l.compare(f.Commit, []dashboard.Check{r}, began, began)
}

func (l *ledger) trusted(forge dashboard.Forge) bool { return l.agg.CheckFactsTrustedForTest(forge) }

func (l *ledger) counts(forge dashboard.Forge) dashboard.FactComparisonCount {
	return l.agg.FactComparisons(forge, dashboard.FactCheck)
}
