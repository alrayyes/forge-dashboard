package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// reopened is a delivered thread opened again on o/a#1, which the record of
// threads proves or not.
func reopened(proven bool) factArrived {
	c := reviewArrived(ForgeGitHub, "", proven)
	c.fact.Thread = ThreadUnresolved

	return c
}

// threadBoard has pull request o/a#1 with that many open threads.
func threadBoard(open int) board {
	b := reviewedBoard()
	b.snap.PullRequests[0].UnresolvedThreads = &open

	return b
}

func threads(b board) int { return *b.snap.PullRequests[0].UnresolvedThreads }

// threadRead is a complete poll of o/a#1, numbered seq, that finds no thread
// open.
func threadRead(seq uint64) pollRead {
	return recheckPoll(seq, PullRequest{
		Forge: ForgeGitHub, Repo: "o/a", Number: 1, HeadSHA: "abc1234", UnresolvedThreads: new(int),
	})
}

func TestApply_AProvenReopenedThreadIsShownMarkedAndFetched(t *testing.T) {
	t.Parallel()
	before := threadBoard(0)

	b, eff := apply(before, reopened(true), applyNow)

	assert.True(t, eff.wrote)
	assert.Equal(t, 1, threads(b))
	assert.True(t, b.snap.PullRequests[0].Rechecking, "mergeability isn't stated")
	assert.Equal(t, 0, threads(before), "the board it was applied to is left as it was")
	assert.Equal(t, []Item{{ItemPullRequest, "o/a", 1}}, eff.fetch)
}

// The delivery says there is an open thread, not how many, and it can come
// twice.
func TestApply_AReopenedThreadNeverCountsPastOne(t *testing.T) {
	t.Parallel()
	for name, open := range map[string]int{"already one": 1, "several": 3} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b := delivered(threadBoard(open), reopened(true), reopened(true))

			assert.Equal(t, open, threads(b))
		})
	}
}

func TestApply_AnUnprovenReopenedThreadIsLeftToTheRefetch(t *testing.T) {
	t.Parallel()

	b, eff := apply(threadBoard(0), reopened(false), applyNow)

	assert.Equal(t, 0, threads(b))
	assert.False(t, b.snap.PullRequests[0].Rechecking)
	assert.Equal(t, []Item{{ItemPullRequest, "o/a", 1}}, eff.fetch)
}

func TestApply_ARowThatCannotCountThreadsGetsNoCount(t *testing.T) {
	t.Parallel()

	b := delivered(reviewedBoard(), reopened(true))

	assert.Nil(t, b.snap.PullRequests[0].UnresolvedThreads)
	assert.True(t, b.snap.PullRequests[0].Rechecking)
}

func TestApply_AShownThreadIsKeptAgainstAnOlderRead(t *testing.T) {
	t.Parallel()
	b := delivered(threadBoard(0), reopened(true))

	older, _ := apply(b, threadRead(10), applyNow)
	newer, _ := apply(b, threadRead(11), applyNow)

	assert.Equal(t, 1, threads(older))
	assert.Equal(t, 0, threads(newer))
}

func TestApply_AResolvedThreadEndsTheHold(t *testing.T) {
	t.Parallel()
	resolved := reopened(true)
	resolved.fact.Thread = ThreadResolved
	b := delivered(threadBoard(0), reopened(true), resolved)

	got, _ := apply(b, threadRead(10), applyNow)

	assert.Equal(t, 0, threads(got))
}

func TestAggregator_AReopenedThreadIsProvenOnItsOwnRecordAndForge(t *testing.T) {
	t.Parallel()
	gh := threaded(ThreadUnresolved)
	forgejo := gh
	forgejo.Forge = ForgeForgejo
	agreed := func(f Fact, n int) []Comparison {
		out := make([]Comparison, n)
		for i := range out {
			out[i] = Comparison{Fact: f}
		}

		return out
	}
	verdicts := reviewArrived(ForgeGitHub, VerdictApproved, false).fact

	for name, tc := range map[string]struct {
		record []Comparison
		proven bool
	}{
		"twenty agreed":     {agreed(gh, trustedAgreements), true},
		"one short":         {agreed(gh, trustedAgreements-1), false},
		"one differed":      {append(agreed(gh, trustedAgreements), Comparison{Fact: gh, Differs: true}), false},
		"the other forge's": {agreed(forgejo, trustedAgreements), false},
		"verdicts alone":    {agreed(verdicts, trustedAgreements), false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			a := NewAggregator(nil)
			a.recordComparisons(tc.record)

			assert.Equal(t, tc.proven, a.proves(gh))
		})
	}
}

// A poll begun before the delivery, of another pull request in the
// repository, writes this one's row again after a newer poll has said the
// thread is gone.
func TestApply_ANewerPollsAnswerOutlivesAShownThread(t *testing.T) {
	t.Parallel()
	b := delivered(withSecond(threadBoard(0)), reopened(true))

	newer, _ := apply(b, threadRead(11), applyNow)
	older, _ := apply(newer, secondRead(10), applyNow)

	assert.Equal(t, 0, threads(older))
}

// withSecond is b with a second pull request, o/a#2.
func withSecond(b board) board {
	b.snap.PullRequests = append(b.snap.PullRequests, secondRead(0).result.Pulls[0])

	return b
}

// secondRead is a poll of o/a#2, numbered seq.
func secondRead(seq uint64) pollRead {
	return recheckPoll(seq, PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 2, HeadSHA: "def5678"})
}

// A change applies to a copy, so the board it was applied to keeps its hold.
func TestApply_EndingAHoldLeavesTheBoardBeforeItAlone(t *testing.T) {
	t.Parallel()
	b := delivered(threadBoard(0), reopened(true))
	resolved := reopened(true)
	resolved.fact.Thread = ThreadResolved

	delivered(b, resolved)
	read, _ := apply(b, threadRead(10), applyNow)

	assert.Equal(t, 1, threads(read))
}

func TestApply_NoMoreThreadsAreHeldThanTheLimit(t *testing.T) {
	t.Parallel()
	b := threadBoard(0)
	for i := range maxPendingFacts {
		b.openedThreads[pullRequestKey(ForgeGitHub, "o/other", i+1)] = openedThread{at: applyNow}
	}

	b = delivered(b, reopened(true))

	assert.Equal(t, 0, threads(b))
	assert.Len(t, b.openedThreads, maxPendingFacts)
}

func TestApply_AShownThreadIsForgottenAfterItsLife(t *testing.T) {
	t.Parallel()
	b := delivered(threadBoard(0), reopened(true))

	b.pruneShown(applyNow.Add(pendingLife))

	assert.Empty(t, b.openedThreads)
}
