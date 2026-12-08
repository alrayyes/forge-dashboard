package dashboard

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func checkFact(mod func(*CheckFact)) CheckFact {
	f := CheckFact{
		Forge: ForgeGitHub, Repo: "o/r", Commit: "abc1234", Source: "workflow", Name: "test",
		RunID: 9, Attempt: 1, Status: CheckStatusQueued,
	}
	if mod != nil {
		mod(&f)
	}

	return f
}

var t0 = time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)

func TestCheckLedger_StoresEqualAnInOrderDeliveryWhateverArrives(t *testing.T) {
	t.Parallel()

	inOrder := []CheckFact{
		checkFact(nil),
		checkFact(func(f *CheckFact) { f.Status = CheckStatusInProgress }),
		checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "failure" }),
		checkFact(func(f *CheckFact) { f.Attempt = 2 }),
		checkFact(func(f *CheckFact) { f.Attempt, f.Status, f.Conclusion = 2, CheckStatusCompleted, "success" }),
		checkFact(func(f *CheckFact) { f.Name = "lint"; f.Status = CheckStatusInProgress }),
		// Two completions of one attempt that disagree: whichever arrives first, one stays.
		checkFact(func(f *CheckFact) { f.Name = "lint"; f.Status, f.Conclusion = CheckStatusCompleted, "failure" }),
		checkFact(func(f *CheckFact) { f.Name = "lint"; f.Status, f.Conclusion = CheckStatusCompleted, "success" }),
	}
	want := (&checkLedger{}).fill(inOrder, t0)

	for seed := range uint64(50) {
		shuffled := slices.Clone(inOrder)
		shuffled = append(shuffled, inOrder...) // duplicates
		r := rand.New(rand.NewPCG(seed, 1))     //nolint:gosec // a seeded shuffle for a test, not a secret
		r.Shuffle(len(shuffled), func(i, j int) { shuffled[i], shuffled[j] = shuffled[j], shuffled[i] })

		assert.Equal(t, want, (&checkLedger{}).fill(shuffled, t0), "seed %d", seed)
	}
	require.Len(t, want, 2)
}

func TestCheckLedger_LaterAttemptReplacesAndState_OnlyMovesForward(t *testing.T) {
	t.Parallel()

	var l checkLedger
	l.record(checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" }), t0)
	l.record(checkFact(func(f *CheckFact) { f.Status = CheckStatusInProgress }), t0)
	assert.Equal(t, CheckStatusCompleted, l.facts()[0].Status, "a later delivery of an earlier state changes nothing")

	l.record(checkFact(func(f *CheckFact) { f.Attempt = 2 }), t0)
	got := l.facts()
	require.Len(t, got, 1)
	assert.EqualValues(t, 2, got[0].Attempt)
	assert.Equal(t, CheckStatusQueued, got[0].Status, "the new attempt starts over")
}

func TestCheckLedger_ARerunOfACheckWithNoRunReplacesTheEarlierOne(t *testing.T) {
	t.Parallel()

	app := func(id int64, status CheckStatus, conclusion CheckConclusion) CheckFact {
		return checkFact(func(f *CheckFact) {
			f.Source, f.RunID, f.Attempt, f.CheckID, f.Status, f.Conclusion = "app:codecov", 0, 0, id, status, conclusion
		})
	}
	first, rerun := app(1, CheckStatusCompleted, "failure"), app(2, CheckStatusQueued, "")

	var a, b checkLedger
	a.record(first, t0)
	a.record(rerun, t0)
	b.record(rerun, t0)
	b.record(first, t0)
	b.record(first, t0)
	assert.Equal(t, a.facts(), b.facts(), "either order, once or twice")
	got := a.facts()
	require.Len(t, got, 1)
	assert.EqualValues(t, 2, got[0].CheckID)
	assert.Equal(t, CheckStatusQueued, got[0].Status, "the rerun starts over, behind the earlier failure")
}

func TestCheckLedger_KeepsOtherRunsSourcesAndEventsApart(t *testing.T) {
	t.Parallel()

	var l checkLedger
	l.record(checkFact(nil), t0)
	l.record(checkFact(func(f *CheckFact) { f.RunID = 10 }), t0)
	l.record(checkFact(func(f *CheckFact) { f.Source = "app:other" }), t0)
	l.record(checkFact(func(f *CheckFact) { f.Event = "push" }), t0)
	l.record(checkFact(func(f *CheckFact) { f.Commit = "def5678" }), t0)

	assert.Len(t, l.facts(), 5)
}

func TestCheckLedger_ForgetsByAgeAndCount(t *testing.T) {
	t.Parallel()

	var l checkLedger
	l.record(checkFact(nil), t0)
	l.record(checkFact(func(f *CheckFact) { f.Name = "new" }), t0.Add(heldFactLife))
	got := l.facts()
	require.Len(t, got, 1, "a day old goes")
	assert.Equal(t, "new", got[0].Name)

	var many checkLedger
	for i := range maxCheckFacts + 10 {
		many.record(checkFact(func(f *CheckFact) { f.RunID = int64(i + 1) }), t0.Add(time.Duration(i)*time.Second))
	}
	assert.Len(t, many.facts(), maxCheckFacts)
}

func read(mod func(*Check)) Check {
	c := Check{Name: "test", RunID: 9, RunAttempt: 1, Status: CheckStatusInProgress}
	if mod != nil {
		mod(&c)
	}

	return c
}

func TestCheckLedger_Compare(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)

	cases := map[string]struct {
		fact CheckFact
		read Check
		want []CheckDisagreement
	}{
		"agree": {checkFact(func(f *CheckFact) { f.Status = CheckStatusInProgress }), read(nil), nil},
		"fact behind the read moved forward": {
			checkFact(nil), read(nil), nil,
		},
		"fact ahead of the read": {
			checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" }), read(nil),
			[]CheckDisagreement{{Field: "status", Fact: "completed", Read: "in_progress", SameVersion: true}},
		},
		"conclusion differs": {
			checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" }),
			read(func(c *Check) { c.Status, c.Conclusion = CheckStatusCompleted, "failure" }),
			[]CheckDisagreement{{Field: "conclusion", Fact: "success", Read: "failure", SameVersion: true}},
		},
		"another attempt is counted apart": {
			checkFact(func(f *CheckFact) { f.Status = CheckStatusCompleted; f.Conclusion = "failure" }),
			read(func(c *Check) { c.RunAttempt = 2; c.Status = CheckStatusInProgress }),
			[]CheckDisagreement{{Field: "status", Fact: "completed", Read: "in_progress", SameVersion: false}},
		},
		"attempt not said is the same version": {
			checkFact(func(f *CheckFact) { f.Attempt = 0; f.Status = CheckStatusCompleted; f.Conclusion = "failure" }),
			read(func(c *Check) { c.Status = CheckStatusCompleted; c.Conclusion = "success" }),
			[]CheckDisagreement{{Field: "conclusion", Fact: "failure", Read: "success", SameVersion: true}},
		},
		"a read the server could not grade says nothing": {
			checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" }),
			read(func(c *Check) { c.Status = CheckStatusUnknown }), nil,
		},
		"a read with no status says nothing": {
			checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" }),
			read(func(c *Check) { c.Status = "" }), nil,
		},
		"a read that finished with no conclusion says nothing of the conclusion": {
			checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" }),
			read(func(c *Check) { c.Status, c.Conclusion = CheckStatusCompleted, "" }), nil,
		},
		"a fact that finished with no conclusion says nothing of the conclusion": {
			checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "" }),
			read(func(c *Check) { c.Status, c.Conclusion = CheckStatusCompleted, "success" }), nil,
		},
		"neutral named by both is no disagreement": {
			checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "neutral" }),
			read(func(c *Check) { c.Status, c.Conclusion = CheckStatusCompleted, "neutral" }), nil,
		},
		"action_required named by both is no disagreement": {
			checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "action_required" }),
			read(func(c *Check) { c.Status, c.Conclusion = CheckStatusCompleted, "action_required" }), nil,
		},
		"waiting and queued are the same step": {
			checkFact(func(f *CheckFact) { f.Status = CheckStatusWaiting }),
			read(func(c *Check) { c.Status = CheckStatusQueued }), nil,
		},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var l checkLedger
			l.record(tc.fact, t0)
			got := l.compare(tc.fact.Forge, tc.fact.Repo, tc.fact.Commit, []Check{tc.read}, began, began)
			for i := range got {
				got[i].At = time.Time{}
			}
			for i := range tc.want {
				tc.want[i].Kind, tc.want[i].Forge, tc.want[i].Repo = FactCheck, ForgeGitHub, "o/r"
				tc.want[i].Commit, tc.want[i].Name = "abc1234", "test"
			}
			assert.Equal(t, tc.want, got)
		})
	}
}

func TestCheckLedger_CompareForgetsWhatIsADayOld(t *testing.T) {
	t.Parallel()
	var l checkLedger
	ahead := checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" })
	l.record(ahead, t0)
	later := t0.Add(heldFactLife)

	assert.Empty(t, l.compare(ahead.Forge, ahead.Repo, ahead.Commit, []Check{read(nil)}, later, later.Add(time.Second)),
		"a fact a day old no longer counts, though nothing was recorded since")
	assert.Empty(t, l.facts())
}

func TestCheckLedger_CompareSkipsWhatItCannotProve(t *testing.T) {
	t.Parallel()
	var l checkLedger
	ahead := checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" })
	l.record(ahead, t0.Add(2*time.Minute))

	assert.Empty(t, l.compare(ahead.Forge, ahead.Repo, ahead.Commit, []Check{read(nil)}, t0.Add(time.Minute), t0.Add(3*time.Minute)),
		"a fact that arrived after the read began says nothing about it")
	assert.Empty(t, l.compare(ahead.Forge, ahead.Repo, "ffff000", []Check{read(nil)}, t0.Add(3*time.Minute), t0.Add(4*time.Minute)),
		"another commit")
	assert.Empty(t, l.compare(ahead.Forge, ahead.Repo, ahead.Commit, []Check{read(func(c *Check) { c.Name = "other" })}, t0.Add(3*time.Minute), t0.Add(4*time.Minute)),
		"a check the read has no match for")
}

func TestCheckLedger_RecordsAreCappedByCount(t *testing.T) {
	t.Parallel()
	var l checkLedger
	f := checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" })
	l.record(f, t0)
	for i := range maxCheckDisagreements + 5 {
		l.compare(f.Forge, f.Repo, f.Commit, []Check{read(nil)}, t0.Add(time.Minute), t0.Add(time.Duration(i+2)*time.Minute))
	}
	assert.Len(t, l.disagreements(t0.Add(time.Hour)), maxCheckDisagreements)
}

// fill records facts at at and returns what is stored.
func (l *checkLedger) fill(facts []CheckFact, at time.Time) []CheckFact {
	for _, f := range facts {
		l.record(f, at)
	}

	return l.facts()
}

func TestCheckLedger_TrustsAForgeOnlyOnAgreementAndNoSameAttemptDifference(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)
	agree := func(l *checkLedger, n int) {
		for i := range n {
			f := checkFact(func(f *CheckFact) { f.Commit = fmt.Sprintf("c%d", i); f.Status = CheckStatusInProgress })
			l.record(f, t0)
			l.compare(f.Forge, f.Repo, f.Commit, []Check{read(nil)}, began, began)
		}
	}

	var few checkLedger
	agree(&few, trustedAgreements-1)
	assert.False(t, few.trusted(ForgeGitHub))

	var enough checkLedger
	agree(&enough, trustedAgreements)
	assert.True(t, enough.trusted(ForgeGitHub))
	assert.False(t, enough.trusted(ForgeForgejo), "evidence is per forge")

	// A fact behind the read only moved forward: it is no agreement either.
	var behind checkLedger
	for range trustedAgreements {
		behind.record(checkFact(nil), t0)
		behind.compare(ForgeGitHub, "o/r", "abc1234", []Check{read(nil)}, began, began)
	}
	assert.False(t, behind.trusted(ForgeGitHub))

	// Another attempt differing is counted apart and does not untrust.
	other := enough.compareOne(checkFact(func(f *CheckFact) {
		f.Commit = "zz"
		f.Status, f.Conclusion = CheckStatusCompleted, "failure"
	}), read(func(c *Check) { c.RunAttempt = 2 }), began)
	assert.NotEmpty(t, other)
	assert.True(t, enough.trusted(ForgeGitHub))

	// One difference of the same attempt untrusts it for good.
	same := enough.compareOne(checkFact(func(f *CheckFact) {
		f.Commit = "yy"
		f.Status, f.Conclusion = CheckStatusCompleted, "failure"
	}), read(nil), began)
	assert.NotEmpty(t, same)
	assert.False(t, enough.trusted(ForgeGitHub))
	agree(&enough, trustedAgreements)
	assert.False(t, enough.trusted(ForgeGitHub))
}

// compareOne records f and compares r against it.
func (l *checkLedger) compareOne(f CheckFact, r Check, began time.Time) []CheckDisagreement {
	l.record(f, t0)

	return l.compare(f.Forge, f.Repo, f.Commit, []Check{r}, began, began)
}

func TestCheckLedger_CountsAnAgreementOnlyWhenTheReadSaysTheSame(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)
	count := func(f CheckFact, r Check) int {
		var l checkLedger
		l.compareOne(f, r, began)

		return l.comparisons().count(ForgeGitHub, FactCheck).Agreed
	}
	withStatus := func(s CheckStatus) func(*CheckFact) { return func(f *CheckFact) { f.Status = s } }

	assert.Equal(t, 1, count(checkFact(withStatus(CheckStatusInProgress)), read(nil)), "same word counts")
	assert.Zero(t, count(checkFact(withStatus(CheckStatusQueued)), read(func(c *Check) { c.Status = CheckStatusWaiting })),
		"queued and waiting share a rank but are not the same word")
	assert.Zero(t, count(checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" }),
		read(func(c *Check) { c.Status, c.Conclusion = CheckStatusCompleted, "" })), "a read with no conclusion proves nothing")
	assert.Zero(t, count(checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "" }),
		read(func(c *Check) { c.Status, c.Conclusion = CheckStatusCompleted, "success" })), "nor does a fact with none")
	assert.Equal(t, 1, count(checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" }),
		read(func(c *Check) { c.Status, c.Conclusion = CheckStatusCompleted, "success" })))
}

func TestCheckLedger_CountsOneFactOnceHoweverOftenAReadMeetsIt(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)
	var l checkLedger
	f := checkFact(func(f *CheckFact) { f.Status = CheckStatusInProgress })
	l.record(f, t0)
	for range trustedAgreements * 2 {
		l.compare(f.Forge, f.Repo, f.Commit, []Check{read(nil)}, began, began)
	}
	assert.Equal(t, 1, l.comparisons().count(ForgeGitHub, FactCheck).Agreed)
	assert.False(t, l.trusted(ForgeGitHub))

	// A delivery of the same state again is the same fact.
	l.record(f, t0.Add(time.Second))
	l.compare(f.Forge, f.Repo, f.Commit, []Check{read(nil)}, began, began)
	assert.Equal(t, 1, l.comparisons().count(ForgeGitHub, FactCheck).Agreed)

	// A fact that moved on is a new one to agree with.
	done := f
	done.Status, done.Conclusion = CheckStatusCompleted, "success"
	l.record(done, t0.Add(2*time.Second))
	l.compare(f.Forge, f.Repo, f.Commit, []Check{read(func(c *Check) { c.Status, c.Conclusion = CheckStatusCompleted, "success" })}, began, began)
	assert.Equal(t, 2, l.comparisons().count(ForgeGitHub, FactCheck).Agreed)
}

func statusFact(id int64, status CheckStatus, conclusion CheckConclusion) CheckFact {
	return checkFact(func(f *CheckFact) {
		f.Source, f.Name, f.RunID, f.Attempt = CheckSourceStatus, "cover", 0, 0
		f.CheckID, f.Status, f.Conclusion = id, status, conclusion
	})
}

func TestCheckLedger_CommitStatusesStoreTheSameInAnyOrder(t *testing.T) {
	t.Parallel()

	inOrder := []CheckFact{
		statusFact(1, CheckStatusInProgress, ""),
		statusFact(2, CheckStatusCompleted, "failure"),
		statusFact(3, CheckStatusInProgress, ""),
	}
	want := (&checkLedger{}).fill(inOrder, t0)
	require.Equal(t, []CheckFact{inOrder[2]}, want, "the newest status of a name stands")

	for seed := range uint64(20) {
		shuffled := append(slices.Clone(inOrder), inOrder...)
		r := rand.New(rand.NewPCG(seed, 1)) //nolint:gosec // a seeded shuffle for a test, not a secret
		r.Shuffle(len(shuffled), func(i, j int) { shuffled[i], shuffled[j] = shuffled[j], shuffled[i] })

		assert.Equal(t, want, (&checkLedger{}).fill(shuffled, t0), "seed %d", seed)
	}
}

func TestCheckLedger_ComparesACommitStatusOnlyWithAStatus(t *testing.T) {
	t.Parallel()

	failed := Check{Name: "cover", Status: CheckStatusCompleted, Conclusion: "failure"}
	passedRun := Check{Name: "cover", Status: CheckStatusInProgress, JobID: 8}
	compare := func(f CheckFact, read Check) []CheckDisagreement {
		var l checkLedger
		l.record(f, t0)

		return l.compare(ForgeGitHub, "o/r", "abc1234", []Check{read}, t0.Add(time.Second), t0.Add(2*time.Second))
	}
	status := statusFact(1, CheckStatusCompleted, "success")

	got := compare(status, failed)
	require.Len(t, got, 1)
	assert.Equal(t, "conclusion", got[0].Field)
	assert.Equal(t, FactCheck, got[0].Kind)

	assert.Empty(t, compare(status, passedRun), "a check run of the same name is another thing")
	app := checkFact(func(f *CheckFact) {
		f.Source, f.Name, f.RunID, f.Attempt, f.CheckID = "app:codecov", "cover", 0, 0, 8
		f.Status, f.Conclusion = CheckStatusCompleted, "success"
	})
	assert.Empty(t, compare(app, failed), "a status is not the app's check run")
}

// A status shares its record with no check run until it has one of its own: its
// outcome must not make check runs trusted, or untrusted.
func TestCheckLedger_ACommitStatusIsNoEvidenceForCheckRuns(t *testing.T) {
	t.Parallel()

	var l checkLedger
	for i := range trustedAgreements {
		f := statusFact(int64(i+1), CheckStatusCompleted, "success")
		f.Name = fmt.Sprint("s", i)
		l.record(f, t0)
		l.compare(ForgeGitHub, "o/r", "abc1234",
			[]Check{{Name: f.Name, Status: CheckStatusCompleted, Conclusion: "success"}}, t0.Add(time.Second), t0.Add(time.Second))
	}

	assert.False(t, l.trusted(ForgeGitHub))

	for i := range trustedAgreements {
		name := fmt.Sprint("job", i)
		l.record(checkFact(func(f *CheckFact) { f.Name, f.Status, f.Conclusion = name, CheckStatusCompleted, "success" }), t0)
		l.compare(ForgeGitHub, "o/r", "abc1234",
			[]Check{{Name: name, RunID: 9, Status: CheckStatusCompleted, Conclusion: "success"}}, t0.Add(time.Second), t0.Add(time.Second))
	}
	l.record(statusFact(99, CheckStatusCompleted, "success"), t0)
	found := l.compare(ForgeGitHub, "o/r", "abc1234",
		[]Check{{Name: "cover", Status: CheckStatusCompleted, Conclusion: "failure"}}, t0.Add(time.Second), t0.Add(time.Second))

	require.Len(t, found, 1)
	assert.True(t, l.trusted(ForgeGitHub))
}
