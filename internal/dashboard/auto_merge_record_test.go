package dashboard_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func autoMergePR(on bool) dashboard.PullRequest {
	pr := botPR("a", false, dashboard.CIPending)
	pr.AutoMergeEnabled = &on
	if on {
		pr.AutoMergeHeldBy = dashboard.AutoMergeHeldByForge
	}

	return pr
}

func recordAutoMerge(agg *dashboard.Aggregator, on bool) {
	agg.RecordAutoMerge(dashboard.ForgeGitHub, "o/r", 7, on)
}

func assertAutoMerge(t *testing.T, snap dashboard.Snapshot, on bool) {
	t.Helper()

	require.Len(t, snap.PullRequests, 1)
	pr := snap.PullRequests[0]
	require.NotNil(t, pr.AutoMergeEnabled)
	assert.Equal(t, on, *pr.AutoMergeEnabled)
	holder := dashboard.AutoMergeHolder("")
	if on {
		holder = dashboard.AutoMergeHeldByForge
	}
	assert.Equal(t, holder, pr.AutoMergeHeldBy)
}

func TestAggregator_RecordAutoMerge(t *testing.T) {
	t.Parallel()

	for name, on := range map[string]bool{"turned on": true, "turned off": false} {
		t.Run(name+": the snapshot and subscribers say so at once", func(t *testing.T) {
			t.Parallel()
			agg, _ := botAggregator(t, newBotSource(autoMergePR(!on)))
			ch, unsubscribe := agg.Subscribe()
			defer unsubscribe()

			recordAutoMerge(agg, on)

			assertAutoMerge(t, agg.Get(), on)
			select {
			case snap := <-ch:
				assertAutoMerge(t, snap, on)
			case <-time.After(time.Second):
				t.Fatal("subscriber was not told")
			}
		})

		for read, refresh := range map[string]func(*testing.T, *dashboard.Aggregator){
			"full": func(t *testing.T, agg *dashboard.Aggregator) {
				t.Helper()
				agg.Refresh(t.Context())
			},
			"scoped": func(t *testing.T, agg *dashboard.Aggregator) {
				t.Helper()
				agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "r", "o/r")
			},
		} {
			t.Run(name+": a "+read+" read that started earlier can't put the old state back", func(t *testing.T) {
				t.Parallel()
				src := newBotSource(autoMergePR(!on))
				agg, _ := botAggregator(t, src)
				gate, started := make(chan struct{}), make(chan struct{})
				src.mu.Lock()
				src.gate, src.started = gate, started
				src.mu.Unlock()
				done := make(chan struct{})
				go func() { refresh(t, agg); close(done) }()
				<-started

				recordAutoMerge(agg, on)
				close(gate)
				<-done

				assertAutoMerge(t, agg.Get(), on)
			})
		}

		t.Run(name+": a later read wins", func(t *testing.T) {
			t.Parallel()
			src := newBotSource(autoMergePR(!on))
			agg, _ := botAggregator(t, src)
			recordAutoMerge(agg, on)

			// Someone changed it back on the forge.
			agg.Refresh(t.Context())

			assertAutoMerge(t, agg.Get(), !on)
		})
	}
}

// forgettingClient is a forge client that remembers scheduled merges, as
// Forgejo's does.
type forgettingClient struct {
	*fakeForgeClient

	forgotten []string
}

func (c *forgettingClient) ForgetScheduledMerge(owner, name string, number int) {
	c.forgotten = append(c.forgotten, fmt.Sprintf("%s/%s#%d", owner, name, number))
}

// main.go registers Forgejo behind a GenericSource, so the client's cache is
// only reachable through it.
func TestAggregator_RecordAutoMergeOffForgetsTheScheduleThroughAGenericSource(t *testing.T) {
	t.Parallel()

	client := &forgettingClient{fakeForgeClient: &fakeForgeClient{}}
	agg := dashboard.NewAggregator([]dashboard.Source{dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 1)})

	agg.RecordAutoMerge(dashboard.ForgeForgejo, "o/r", 7, true)
	assert.Empty(t, client.forgotten, "scheduling one forgets nothing")

	agg.RecordAutoMerge(dashboard.ForgeForgejo, "o/r", 7, false)
	assert.Equal(t, []string{"o/r#7"}, client.forgotten)

	agg.RecordAutoMerge(dashboard.ForgeGitHub, "o/r", 8, false)
	assert.Equal(t, []string{"o/r#7"}, client.forgotten, "another forge's cancel is not this client's")
}

// A row a pass carried over was not read, so it can't retire the held state: a
// read that started before the change may still be on its way.
func TestAggregator_RowsCarriedOverKeepTheHeldAutoMergeState(t *testing.T) {
	t.Parallel()

	for name, carry := range map[string]func(*botSource){
		"a repo whose pull request list failed": func(s *botSource) {
			s.prs = nil
			s.failed = []dashboard.FailedRepo{{FullName: "o/r", PullRequests: true}}
		},
		"a repo the source skipped as unchanged": func(s *botSource) {
			s.prs = nil
			s.unchanged = []string{"o/r"}
		},
		"a forge that failed to answer": func(s *botSource) { s.reachable = false },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := newBotSource(autoMergePR(true))
			agg, _ := botAggregator(t, src)
			recordAutoMerge(agg, false)

			src.mu.Lock()
			carry(src)
			src.mu.Unlock()
			agg.Refresh(t.Context())

			assertAutoMerge(t, agg.Get(), false)
			assert.Equal(t, 1, agg.AutoMergeOverrideCount())
		})
	}

	t.Run("an installation that failed to answer", func(t *testing.T) {
		t.Parallel()
		other := autoMergePR(true)
		other.Repo = "two/r"
		one, two := newBotSource(autoMergePR(true)), newBotSource(other)
		// The multi-installation source knows whose rows to keep by the repos.
		two.repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "two/r"}}
		agg := dashboard.NewAggregator([]dashboard.Source{github.NewMulti([]github.Member{
			{ID: 1, Account: "o", Source: one},
			{ID: 2, Account: "two", Source: two},
		})})
		agg.Refresh(t.Context())
		agg.RecordAutoMerge(dashboard.ForgeGitHub, "two/r", 7, false)

		two.mu.Lock()
		two.reachable = false
		two.mu.Unlock()
		agg.Refresh(t.Context())

		require.Len(t, agg.Get().PullRequests, 2, "the failed installation's row was carried over")
		assert.Equal(t, 1, agg.AutoMergeOverrideCount())
	})
}

func TestAggregator_APullRequestThatLeavesTheBoardTakesItsHeldAutoMergeState(t *testing.T) {
	t.Parallel()

	src := newBotSource(autoMergePR(true))
	agg, _ := botAggregator(t, src)
	recordAutoMerge(agg, false)
	require.Equal(t, 1, agg.AutoMergeOverrideCount())

	src.set()
	agg.Refresh(t.Context())

	assert.Zero(t, agg.AutoMergeOverrideCount())
}

func TestAggregator_PollCIAndTheHeldAutoMergeState(t *testing.T) {
	t.Parallel()

	quiet := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 8, CI: dashboard.CISuccess}
	for name, test := range map[string]struct{ number, held int }{
		"a poll that read the pull request retires it": {number: 7, held: 0},
		"a poll that did not read it keeps it":         {number: 8, held: 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := newBatchSource()
			src.setRepo("o/r", []dashboard.PullRequest{pendingPR("o/r", 7), quiet})
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())
			// Off, since an armed pull request is one the poll asks about.
			agg.RecordAutoMerge(dashboard.ForgeGitHub, "o/r", test.number, false)

			agg.PollCI(t.Context())

			require.Len(t, src.lastBatch(), 1, "only the pending pull request is asked about")
			assert.Equal(t, test.held, agg.AutoMergeOverrideCount())
		})
	}
}

// A read given up on and landing late is held to the same rule.
func TestAggregator_ALateReadAndTheHeldAutoMergeState(t *testing.T) {
	t.Parallel()

	result := func(on bool) dashboard.Result {
		pr := autoMergePR(on)
		pr.Forge = dashboard.ForgeForgejo

		return dashboard.Result{
			Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
			PullRequests: []dashboard.PullRequest{pr},
		}
	}
	for name, test := range map[string]struct {
		before bool
		want   bool
		held   int
	}{
		"started after the change, it wins":           {before: true, want: true, held: 0},
		"started before the change, it can't undo it": {before: false, want: false, held: 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			timers := newFakeTimers()
			src := &listedSource{hookedCtxSource: &hookedCtxSource{ctxSource: newCtxSource()}, first: result(true)}
			f := lateFixture{src: src.ctxSource, timers: timers}
			f.agg = dashboard.NewAggregator([]dashboard.Source{src},
				dashboard.WithClock(timers.Now),
				dashboard.WithFetchDeadline(lateScheduledDeadline, timers.After),
				dashboard.WithUserFetchDeadline(lateUserDeadline))
			f.agg.Refresh(t.Context())
			src.slow.Store(true)
			record := func() { f.agg.RecordAutoMerge(dashboard.ForgeForgejo, "o/r", 7, false) }
			if test.before {
				record()
			}
			f.giveUp(t, func() { f.agg.Refresh(t.Context()) })
			if !test.before {
				record()
			}
			changes, unsubscribe := f.agg.Subscribe()
			defer unsubscribe()
			for len(changes) > 0 {
				<-changes
			}

			src.answer <- result(true)

			<-changes
			got := f.agg.Get().PullRequests
			require.Len(t, got, 1)
			assert.Equal(t, test.want, *got[0].AutoMergeEnabled)
			assert.Equal(t, test.held, f.agg.AutoMergeOverrideCount())
		})
	}
}

func armedNotAllowedPR() dashboard.PullRequest {
	pr := autoMergePR(true)
	notAllowed := false
	pr.AutoMergeAllowed = &notAllowed

	return pr
}

func assertEnableOffered(t *testing.T, snap dashboard.Snapshot) {
	t.Helper()

	require.Len(t, snap.PullRequests, 1)
	var offered []dashboard.ActionName
	for _, a := range dashboard.AllowedActions(snap.PullRequests[0], nil) {
		offered = append(offered, a.Action)
	}
	assert.Contains(t, offered, dashboard.ActionAutoMerge, "Enable auto-merge is offered after a cancel")
}

// While auto-merge is armed GitHub reads viewerCanEnableAutoMerge as false, so
// the row carries autoMergeAllowed:false. Once the cancel is recorded that read
// is stale and must not hide Enable auto-merge (#6698).
func TestAggregator_RecordAutoMergeOffOffersEnableAutoMerge(t *testing.T) {
	t.Parallel()

	agg, _ := botAggregator(t, newBotSource(armedNotAllowedPR()))

	recordAutoMerge(agg, false)

	assertEnableOffered(t, agg.Get())
}

func TestAggregator_RecordAutoMergeOffOffersEnableAfterAnEarlierReadOfTheArmedRow(t *testing.T) {
	t.Parallel()

	src := newBotSource(armedNotAllowedPR())
	agg, _ := botAggregator(t, src)
	gate, started := make(chan struct{}), make(chan struct{})
	src.mu.Lock()
	src.gate, src.started = gate, started
	src.mu.Unlock()
	done := make(chan struct{})
	go func() { agg.Refresh(t.Context()); close(done) }()
	<-started

	recordAutoMerge(agg, false)
	close(gate)
	<-done

	snap := agg.Get()
	assertAutoMerge(t, snap, false)
	assertEnableOffered(t, snap)
}
