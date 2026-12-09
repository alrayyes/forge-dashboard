package dashboard_test

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCheckLedger_StoresEqualAnInOrderDeliveryWhateverArrives(t *testing.T) {
	t.Parallel()

	inOrder := []dashboard.CheckFact{
		checkFact(nil),
		checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusInProgress }),
		checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "failure" }),
		checkFact(func(f *dashboard.CheckFact) { f.Attempt = 2 }),
		checkFact(func(f *dashboard.CheckFact) {
			f.Attempt, f.Status, f.Conclusion = 2, dashboard.CheckStatusCompleted, "success"
		}),
		checkFact(func(f *dashboard.CheckFact) { f.Name = "lint"; f.Status = dashboard.CheckStatusInProgress }),
		// Two completions of one attempt that disagree: whichever arrives first, one stays.
		checkFact(func(f *dashboard.CheckFact) {
			f.Name = "lint"
			f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "failure"
		}),
		checkFact(func(f *dashboard.CheckFact) {
			f.Name = "lint"
			f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success"
		}),
	}
	want := newLedger(t).fill(inOrder, t0)

	for seed := range uint64(50) {
		shuffled := slices.Clone(inOrder)
		shuffled = append(shuffled, inOrder...) // duplicates
		r := rand.New(rand.NewPCG(seed, 1))     //nolint:gosec // a seeded shuffle for a test, not a secret
		r.Shuffle(len(shuffled), func(i, j int) { shuffled[i], shuffled[j] = shuffled[j], shuffled[i] })

		assert.Equal(t, want, newLedger(t).fill(shuffled, t0), "seed %d", seed)
	}
	require.Len(t, want, 2)
}

func TestCheckLedger_LaterAttemptReplacesAndState_OnlyMovesForward(t *testing.T) {
	t.Parallel()

	l := newLedger(t, "abc1234")
	l.record(checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" }), t0)
	l.record(checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusInProgress }), t0)
	assert.Equal(t, dashboard.CheckStatusCompleted, l.facts()[0].Status, "a later delivery of an earlier state changes nothing")

	l.record(checkFact(func(f *dashboard.CheckFact) { f.Attempt = 2 }), t0)
	got := l.facts()
	require.Len(t, got, 1)
	assert.EqualValues(t, 2, got[0].Attempt)
	assert.Equal(t, dashboard.CheckStatusQueued, got[0].Status, "the new attempt starts over")
}

func TestCheckLedger_ARerunOfACheckWithNoRunReplacesTheEarlierOne(t *testing.T) {
	t.Parallel()

	app := func(id int64, status dashboard.CheckStatus, conclusion dashboard.CheckConclusion) dashboard.CheckFact {
		return checkFact(func(f *dashboard.CheckFact) {
			f.Source, f.RunID, f.Attempt, f.CheckID, f.Status, f.Conclusion = "app:codecov", 0, 0, id, status, conclusion
		})
	}
	first, rerun := app(1, dashboard.CheckStatusCompleted, "failure"), app(2, dashboard.CheckStatusQueued, "")

	a, b := newLedger(t), newLedger(t)
	a.record(first, t0)
	a.record(rerun, t0)
	b.record(rerun, t0)
	b.record(first, t0)
	b.record(first, t0)
	assert.Equal(t, a.facts(), b.facts(), "either order, once or twice")
	got := a.facts()
	require.Len(t, got, 1)
	assert.EqualValues(t, 2, got[0].CheckID)
	assert.Equal(t, dashboard.CheckStatusQueued, got[0].Status, "the rerun starts over, behind the earlier failure")
}

func TestCheckLedger_KeepsOtherRunsSourcesAndEventsApart(t *testing.T) {
	t.Parallel()

	l := newLedger(t, "abc1234")
	l.record(checkFact(nil), t0)
	l.record(checkFact(func(f *dashboard.CheckFact) { f.RunID = 10 }), t0)
	l.record(checkFact(func(f *dashboard.CheckFact) { f.Source = "app:other" }), t0)
	l.record(checkFact(func(f *dashboard.CheckFact) { f.Event = "push" }), t0)
	l.record(checkFact(func(f *dashboard.CheckFact) { f.Commit = "def5678" }), t0)

	assert.Len(t, l.facts(), 5)
}

func TestCheckLedger_ForgetsByAgeAndCount(t *testing.T) {
	t.Parallel()

	l := newLedger(t, "abc1234")
	l.record(checkFact(nil), t0)
	l.record(checkFact(func(f *dashboard.CheckFact) { f.Name = "new" }), t0.Add(dashboard.HeldFactLifeForTest))
	got := l.facts()
	require.Len(t, got, 1, "a day old goes")
	assert.Equal(t, "new", got[0].Name)

	many := newLedger(t, "abc1234")
	for i := range dashboard.MaxCheckFactsForTest + 10 {
		many.record(checkFact(func(f *dashboard.CheckFact) { f.RunID = int64(i + 1) }), t0.Add(time.Duration(i)*time.Second))
	}
	assert.Len(t, many.facts(), dashboard.MaxCheckFactsForTest)
}

func TestCheckLedger_Compare(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)

	cases := map[string]struct {
		fact dashboard.CheckFact
		read dashboard.Check
		want []dashboard.CheckDisagreement
	}{
		"agree": {checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusInProgress }), read(nil), nil},
		"fact behind the read moved forward": {
			checkFact(nil), read(nil), nil,
		},
		"fact ahead of the read": {
			checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" }), read(nil),
			[]dashboard.CheckDisagreement{{Field: "status", Fact: "completed", Read: "in_progress", SameVersion: true}},
		},
		"conclusion differs": {
			checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" }),
			read(func(c *dashboard.Check) { c.Status, c.Conclusion = dashboard.CheckStatusCompleted, "failure" }),
			[]dashboard.CheckDisagreement{{Field: "conclusion", Fact: "success", Read: "failure", SameVersion: true}},
		},
		"another attempt is counted apart": {
			checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusCompleted; f.Conclusion = "failure" }),
			read(func(c *dashboard.Check) { c.RunAttempt = 2; c.Status = dashboard.CheckStatusInProgress }),
			[]dashboard.CheckDisagreement{{Field: "status", Fact: "completed", Read: "in_progress", SameVersion: false}},
		},
		"attempt not said is the same version": {
			checkFact(func(f *dashboard.CheckFact) {
				f.Attempt = 0
				f.Status = dashboard.CheckStatusCompleted
				f.Conclusion = "failure"
			}),
			read(func(c *dashboard.Check) { c.Status = dashboard.CheckStatusCompleted; c.Conclusion = "success" }),
			[]dashboard.CheckDisagreement{{Field: "conclusion", Fact: "failure", Read: "success", SameVersion: true}},
		},
		"a read the server could not grade says nothing": {
			checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" }),
			read(func(c *dashboard.Check) { c.Status = dashboard.CheckStatusUnknown }), nil,
		},
		"a read with no status says nothing": {
			checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" }),
			read(func(c *dashboard.Check) { c.Status = "" }), nil,
		},
		"a read that finished with no conclusion says nothing of the conclusion": {
			checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" }),
			read(func(c *dashboard.Check) { c.Status, c.Conclusion = dashboard.CheckStatusCompleted, "" }), nil,
		},
		"a fact that finished with no conclusion says nothing of the conclusion": {
			checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "" }),
			read(func(c *dashboard.Check) { c.Status, c.Conclusion = dashboard.CheckStatusCompleted, "success" }), nil,
		},
		"neutral named by both is no disagreement": {
			checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "neutral" }),
			read(func(c *dashboard.Check) { c.Status, c.Conclusion = dashboard.CheckStatusCompleted, "neutral" }), nil,
		},
		"action_required named by both is no disagreement": {
			checkFact(func(f *dashboard.CheckFact) {
				f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "action_required"
			}),
			read(func(c *dashboard.Check) { c.Status, c.Conclusion = dashboard.CheckStatusCompleted, "action_required" }), nil,
		},
		"waiting and queued are the same step": {
			checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusWaiting }),
			read(func(c *dashboard.Check) { c.Status = dashboard.CheckStatusQueued }), nil,
		},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			l := newLedger(t, "abc1234")
			l.record(tc.fact, t0)
			got := l.compare(tc.fact.Commit, []dashboard.Check{tc.read}, began, began)
			for i := range got {
				got[i].At = time.Time{}
			}
			for i := range tc.want {
				tc.want[i].Kind, tc.want[i].Forge, tc.want[i].Repo = dashboard.FactCheck, dashboard.ForgeGitHub, "o/r"
				tc.want[i].Commit, tc.want[i].Name = "abc1234", "test"
			}
			assert.Equal(t, tc.want, got)
		})
	}
}

func TestCheckLedger_CompareForgetsWhatIsADayOld(t *testing.T) {
	t.Parallel()
	l := newLedger(t, "abc1234")
	ahead := checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" })
	l.record(ahead, t0)
	later := t0.Add(dashboard.HeldFactLifeForTest)

	assert.Empty(t, l.compare(ahead.Commit, []dashboard.Check{read(nil)}, later, later.Add(time.Second)),
		"a fact a day old no longer counts, though nothing was recorded since")
	assert.Empty(t, l.facts())
}

func TestCheckLedger_CompareSkipsWhatItCannotProve(t *testing.T) {
	t.Parallel()
	l := newLedger(t, "abc1234", "ffff000")
	ahead := checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" })
	l.record(ahead, t0.Add(2*time.Minute))

	assert.Empty(t, l.compare(ahead.Commit, []dashboard.Check{read(nil)}, t0.Add(time.Minute), t0.Add(3*time.Minute)),
		"a fact that arrived after the read began says nothing about it")
	assert.Empty(t, l.compare("ffff000", []dashboard.Check{read(nil)}, t0.Add(3*time.Minute), t0.Add(4*time.Minute)),
		"another commit")
	assert.Empty(t, l.compare(ahead.Commit, []dashboard.Check{read(func(c *dashboard.Check) { c.Name = "other" })}, t0.Add(3*time.Minute), t0.Add(4*time.Minute)),
		"a check the read has no match for")
}

func TestCheckLedger_RecordsAreCappedByCount(t *testing.T) {
	t.Parallel()
	l := newLedger(t, "abc1234")
	f := checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" })
	l.record(f, t0)
	for i := range dashboard.MaxCheckDisagreementsForTest + 5 {
		l.compare(f.Commit, []dashboard.Check{read(nil)}, t0.Add(time.Minute), t0.Add(time.Duration(i+2)*time.Minute))
	}
	l.at(t0.Add(time.Hour))
	assert.Len(t, l.agg.CheckDisagreements(), dashboard.MaxCheckDisagreementsForTest)
}

func TestCheckLedger_TrustsAForgeOnlyOnAgreementAndNoSameAttemptDifference(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)
	commits := []string{"abc1234", "zz", "yy"}
	for i := range dashboard.TrustedAgreementsForTest {
		commits = append(commits, fmt.Sprintf("c%d", i))
	}
	agree := func(l *ledger, n int) {
		for i := range n {
			f := checkFact(func(f *dashboard.CheckFact) {
				f.Commit = fmt.Sprintf("c%d", i)
				f.Status = dashboard.CheckStatusInProgress
			})
			l.record(f, t0)
			l.compare(f.Commit, []dashboard.Check{read(nil)}, began, began)
		}
	}

	few := newLedger(t, commits...)
	agree(few, dashboard.TrustedAgreementsForTest-1)
	assert.False(t, few.trusted(dashboard.ForgeGitHub))

	enough := newLedger(t, commits...)
	agree(enough, dashboard.TrustedAgreementsForTest)
	assert.True(t, enough.trusted(dashboard.ForgeGitHub))
	assert.False(t, enough.trusted(dashboard.ForgeForgejo), "evidence is per forge")

	// A fact behind the read only moved forward: it is no agreement either.
	behind := newLedger(t, "abc1234")
	for range dashboard.TrustedAgreementsForTest {
		behind.record(checkFact(nil), t0)
		behind.compare("abc1234", []dashboard.Check{read(nil)}, began, began)
	}
	assert.False(t, behind.trusted(dashboard.ForgeGitHub))

	// Another attempt differing is counted apart and does not untrust.
	other := enough.compareOne(checkFact(func(f *dashboard.CheckFact) {
		f.Commit = "zz"
		f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "failure"
	}), read(func(c *dashboard.Check) { c.RunAttempt = 2 }), began)
	assert.NotEmpty(t, other)
	assert.True(t, enough.trusted(dashboard.ForgeGitHub))

	// One difference of the same attempt untrusts it for good.
	same := enough.compareOne(checkFact(func(f *dashboard.CheckFact) {
		f.Commit = "yy"
		f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "failure"
	}), read(nil), began)
	assert.NotEmpty(t, same)
	assert.False(t, enough.trusted(dashboard.ForgeGitHub))
	agree(enough, dashboard.TrustedAgreementsForTest)
	assert.False(t, enough.trusted(dashboard.ForgeGitHub))
}

func TestCheckLedger_CountsAnAgreementOnlyWhenTheReadSaysTheSame(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)
	count := func(f dashboard.CheckFact, r dashboard.Check) int {
		l := newLedger(t, "abc1234")
		l.compareOne(f, r, began)

		return l.counts(dashboard.ForgeGitHub).Agreed
	}
	withStatus := func(s dashboard.CheckStatus) func(*dashboard.CheckFact) {
		return func(f *dashboard.CheckFact) { f.Status = s }
	}

	assert.Equal(t, 1, count(checkFact(withStatus(dashboard.CheckStatusInProgress)), read(nil)), "same word counts")
	assert.Zero(t, count(checkFact(withStatus(dashboard.CheckStatusQueued)), read(func(c *dashboard.Check) { c.Status = dashboard.CheckStatusWaiting })),
		"queued and waiting share a rank but are not the same word")
	assert.Zero(t, count(checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" }),
		read(func(c *dashboard.Check) { c.Status, c.Conclusion = dashboard.CheckStatusCompleted, "" })), "a read with no conclusion proves nothing")
	assert.Zero(t, count(checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "" }),
		read(func(c *dashboard.Check) { c.Status, c.Conclusion = dashboard.CheckStatusCompleted, "success" })), "nor does a fact with none")
	assert.Equal(t, 1, count(checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" }),
		read(func(c *dashboard.Check) { c.Status, c.Conclusion = dashboard.CheckStatusCompleted, "success" })))
}

func TestCheckLedger_CountsOneFactOnceHoweverOftenAReadMeetsIt(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)
	l := newLedger(t, "abc1234")
	f := checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusInProgress })
	l.record(f, t0)
	for range dashboard.TrustedAgreementsForTest * 2 {
		l.compare(f.Commit, []dashboard.Check{read(nil)}, began, began)
	}
	assert.Equal(t, 1, l.counts(dashboard.ForgeGitHub).Agreed)
	assert.False(t, l.trusted(dashboard.ForgeGitHub))

	// A delivery of the same state again is the same fact.
	l.record(f, t0.Add(time.Second))
	l.compare(f.Commit, []dashboard.Check{read(nil)}, began, began)
	assert.Equal(t, 1, l.counts(dashboard.ForgeGitHub).Agreed)

	// A fact that moved on is a new one to agree with.
	done := f
	done.Status, done.Conclusion = dashboard.CheckStatusCompleted, "success"
	l.record(done, t0.Add(2*time.Second))
	l.compare(f.Commit, []dashboard.Check{read(func(c *dashboard.Check) { c.Status, c.Conclusion = dashboard.CheckStatusCompleted, "success" })}, began, began)
	assert.Equal(t, 2, l.counts(dashboard.ForgeGitHub).Agreed)
}

func TestCheckLedger_CommitStatusesStoreTheSameInAnyOrder(t *testing.T) {
	t.Parallel()

	inOrder := []dashboard.CheckFact{
		statusFact(1, dashboard.CheckStatusInProgress, ""),
		statusFact(2, dashboard.CheckStatusCompleted, "failure"),
		statusFact(3, dashboard.CheckStatusInProgress, ""),
	}
	want := newLedger(t).fill(inOrder, t0)
	require.Equal(t, []dashboard.CheckFact{inOrder[2]}, want, "the newest status of a name stands")

	for seed := range uint64(20) {
		shuffled := append(slices.Clone(inOrder), inOrder...)
		r := rand.New(rand.NewPCG(seed, 1)) //nolint:gosec // a seeded shuffle for a test, not a secret
		r.Shuffle(len(shuffled), func(i, j int) { shuffled[i], shuffled[j] = shuffled[j], shuffled[i] })

		assert.Equal(t, want, newLedger(t).fill(shuffled, t0), "seed %d", seed)
	}
}

func TestCheckLedger_ComparesACommitStatusOnlyWithAStatus(t *testing.T) {
	t.Parallel()

	failed := dashboard.Check{Name: "cover", Status: dashboard.CheckStatusCompleted, Conclusion: "failure"}
	passedRun := dashboard.Check{Name: "cover", Status: dashboard.CheckStatusInProgress, JobID: 8}
	compare := func(f dashboard.CheckFact, read dashboard.Check) []dashboard.CheckDisagreement {
		l := newLedger(t, "abc1234")
		l.record(f, t0)

		return l.compare("abc1234", []dashboard.Check{read}, t0.Add(time.Second), t0.Add(2*time.Second))
	}
	status := statusFact(1, dashboard.CheckStatusCompleted, "success")

	got := compare(status, failed)
	require.Len(t, got, 1)
	assert.Equal(t, "conclusion", got[0].Field)
	assert.Equal(t, dashboard.FactCheck, got[0].Kind)

	assert.Empty(t, compare(status, passedRun), "a check run of the same name is another thing")
	app := checkFact(func(f *dashboard.CheckFact) {
		f.Source, f.Name, f.RunID, f.Attempt, f.CheckID = "app:codecov", "cover", 0, 0, 8
		f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success"
	})
	assert.Empty(t, compare(app, failed), "a status is not the app's check run")
}

// A status shares its record with no check run until it has one of its own: its
// outcome must not make check runs trusted, or untrusted.
func TestCheckLedger_ACommitStatusIsNoEvidenceForCheckRuns(t *testing.T) {
	t.Parallel()

	l := newLedger(t, "abc1234")
	for i := range dashboard.TrustedAgreementsForTest {
		f := statusFact(int64(i+1), dashboard.CheckStatusCompleted, "success")
		f.Name = fmt.Sprint("s", i)
		l.record(f, t0)
		l.compare("abc1234",
			[]dashboard.Check{{Name: f.Name, Status: dashboard.CheckStatusCompleted, Conclusion: "success"}}, t0.Add(time.Second), t0.Add(time.Second))
	}

	assert.False(t, l.trusted(dashboard.ForgeGitHub))

	for i := range dashboard.TrustedAgreementsForTest {
		name := fmt.Sprint("job", i)
		l.record(checkFact(func(f *dashboard.CheckFact) {
			f.Name, f.Status, f.Conclusion = name, dashboard.CheckStatusCompleted, "success"
		}), t0)
		l.compare("abc1234",
			[]dashboard.Check{{Name: name, RunID: 9, Status: dashboard.CheckStatusCompleted, Conclusion: "success"}}, t0.Add(time.Second), t0.Add(time.Second))
	}
	l.record(statusFact(99, dashboard.CheckStatusCompleted, "success"), t0)
	found := l.compare("abc1234",
		[]dashboard.Check{{Name: "cover", Status: dashboard.CheckStatusCompleted, Conclusion: "failure"}}, t0.Add(time.Second), t0.Add(time.Second))

	require.Len(t, found, 1)
	assert.True(t, l.trusted(dashboard.ForgeGitHub))
}
