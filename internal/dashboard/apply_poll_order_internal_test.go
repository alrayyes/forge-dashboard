package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// One rule orders overlapping reads (#5292): a read may not overwrite what a
// read begun after it wrote. These are the overlaps with a CI poll.

func repoReadOf(seq uint64, prs ...PullRequest) repoRead {
	return repoRead{forge: ForgeGitHub, seq: seq, fullName: "o/a", pullRequests: prs, branchOK: true}
}

// fullReadNotListing is a full read numbered seq that could not list o/a's pull
// requests.
func fullReadNotListing(seq uint64) fullRead {
	read := readOfAll(pull("o/b", 2, "read"))
	read.result.FailedRepos = []FailedRepo{{FullName: "o/a", PullRequests: true}}

	return fullRead{seq: seq, forges: []forgeRead{read}}
}

// pollBoard holds two pull requests in o/a and one in o/b.
func pollBoard() board {
	b := applyBoard()
	b.snap.PullRequests = []PullRequest{pull("o/a", 1, "old"), pull("o/a", 5, "old"), pull("o/b", 2, "old")}

	return b
}

func TestApply_ARepoReadOlderThanAPollKeepsOnlyWhatThePollAnswered(t *testing.T) {
	t.Parallel()
	polled := applyAll(pollBoard(), pollOf(3, []PullRequest{pull("o/a", 1, "polled")}, PullRequestRef{FullName: "o/a", Number: 5}))

	read := repoReadOf(2, pull("o/a", 1, "read"), pull("o/a", 5, "read"), pull("o/a", 6, "new"))
	read.issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7}}
	after := applyAll(polled, read)

	assert.Equal(t, map[int]string{1: "polled", 2: "old", 6: "new"}, titles(after.snap.PullRequests))
	assert.Equal(t, read.issues, after.snap.Issues)
}

func TestApply_ARepoReadNewerThanAPollReplacesItsAnswers(t *testing.T) {
	t.Parallel()

	after := applyAll(pollBoard(),
		pollOf(2, []PullRequest{pull("o/a", 1, "polled")}, PullRequestRef{FullName: "o/a", Number: 5}),
		repoReadOf(3, pull("o/a", 1, "read"), pull("o/a", 5, "read")))

	assert.Equal(t, map[int]string{1: "read", 5: "read", 2: "old"}, titles(after.snap.PullRequests))
	assert.Empty(t, after.polled)
}

// scopedReadOf is a scoped read of repo numbered seq, listing one pull request
// and the default branch row, both marked with title.
func scopedReadOf(repo string, seq uint64, number int, title string) repoRead {
	return repoRead{
		forge: ForgeGitHub, seq: seq, fullName: repo, branchOK: true,
		pullRequests: []PullRequest{pull(repo, number, title)},
		branch:       &MainBranch{Forge: ForgeGitHub, FullName: repo, Branch: title},
	}
}

func TestApply_ARepoReadOlderThanOneOfTheSameRepoChangesNothing(t *testing.T) {
	t.Parallel()
	newer := applyAll(pollBoard(), scopedReadOf("o/a", 7, 1, "newer"))

	after, eff := apply(newer, scopedReadOf("o/a", 5, 6, "older"), applyNow)

	assert.False(t, eff.wrote)
	assert.Equal(t, map[int]string{1: "newer", 2: "old"}, titles(after.snap.PullRequests))
	assert.Equal(t, newer.snap, after.snap)
	assert.Equal(t, uint64(7), after.branchSeq[repoKey{ForgeGitHub, "o/a"}])
}

func TestApply_RepoReadsOfDifferentReposBothApply(t *testing.T) {
	t.Parallel()

	after := applyAll(pollBoard(), scopedReadOf("o/a", 7, 1, "a"), scopedReadOf("o/b", 5, 2, "b"))

	assert.Equal(t, map[int]string{1: "a", 2: "b"}, titles(after.snap.PullRequests))
}

func TestApply_ARepoReadNewerThanOneOfTheSameRepoReplacesIt(t *testing.T) {
	t.Parallel()

	after := applyAll(pollBoard(), scopedReadOf("o/a", 5, 6, "older"), scopedReadOf("o/a", 7, 1, "newer"))

	assert.Equal(t, map[int]string{1: "newer", 2: "old"}, titles(after.snap.PullRequests))
	assert.Equal(t, uint64(7), after.branchSeq[repoKey{ForgeGitHub, "o/a"}])
}

// The repository read began at 1, the full read at 2 and the poll at 3.
func TestApply_ARepoReadBetweenAPollAndAnOlderFullReadKeepsThePollsAnswer(t *testing.T) {
	t.Parallel()

	after := applyAll(pollBoard(),
		pollOf(3, []PullRequest{pull("o/a", 1, "polled")}),
		repoReadOf(1, pull("o/a", 1, "scoped"), pull("o/a", 5, "scoped")),
		fullReadOf(2, pull("o/a", 1, "full"), pull("o/a", 5, "full")))

	assert.Equal(t, map[int]string{1: "polled", 5: "full"}, titles(after.snap.PullRequests))
}

// A full read that could not list a repository leaves it open to older reads of
// it, so it must not forget which of its pull requests a poll answered for.
func TestApply_AFullReadThatCouldNotListARepoKeepsItsPollAnswers(t *testing.T) {
	t.Parallel()
	b := applyAll(pollBoard(), pollOf(3, []PullRequest{pull("o/a", 1, "newer")}), fullReadNotListing(4))

	polled := applyAll(b, pollOf(2, []PullRequest{pull("o/a", 1, "older"), pull("o/a", 5, "older")}))
	assert.Equal(t, map[int]string{1: "newer", 5: "older", 2: "read"}, titles(polled.snap.PullRequests))

	scoped := applyAll(b, repoReadOf(2, pull("o/a", 1, "older"), pull("o/a", 5, "older")))
	assert.Equal(t, map[int]string{1: "newer", 5: "older", 2: "read"}, titles(scoped.snap.PullRequests))
}

// What is kept for a repository that can't be listed lasts until a full read
// lists it again (#5478): reads begun since the last one that did stay open to
// it. It is one answer per pull request, so it doesn't pile up.
func TestApply_PollAnswersOfAnUnlistedRepoLastUntilTheNextFullRead(t *testing.T) {
	t.Parallel()
	b := applyAll(pollBoard(), fullReadOf(1, pull("o/a", 1, "old")),
		pollOf(2, []PullRequest{pull("o/a", 1, "polled")}),
		fullReadNotListing(3))
	assert.Len(t, b.polled, 1)

	assert.Len(t, applyAll(b, fullReadNotListing(4)).polled, 1)
	assert.Empty(t, applyAll(b, fullReadOf(4, pull("o/a", 1, "listed"))).polled)
}

// A scoped read that lands out of order must not lower what a newer one
// protects (#5478): the poll begun at 6 is older than the read begun at 7.
func TestApply_AScopedReadLandingOutOfOrderKeepsTheNewerReadsRowsFromAnOlderPoll(t *testing.T) {
	t.Parallel()

	scoped := applyAll(pollBoard(),
		repoReadOf(7, pull("o/a", 1, "seven"), pull("o/a", 5, "seven")),
		repoReadOf(5, pull("o/a", 1, "five"), pull("o/a", 5, "five")))

	after := applyAll(scoped, pollOf(6, []PullRequest{pull("o/a", 1, "polled")}))

	assert.Equal(t, scoped.snap.PullRequests, after.snap.PullRequests)
}

// Full read 2 listed o/a's pull requests, 6 and 10 could not, and a poll begun
// at 4 answered for one. A poll begun at 3 is still open to the repo, but older
// than that answer.
func TestApply_RepeatedFailuresToListARepoKeepAPollAnswerAnOlderPollCouldOverwrite(t *testing.T) {
	t.Parallel()

	after := applyAll(pollBoard(),
		fullReadOf(2, pull("o/a", 1, "full"), pull("o/b", 2, "full")),
		fullReadNotListing(6),
		pollOf(4, []PullRequest{pull("o/a", 1, "answered")}),
		fullReadNotListing(10),
		pollOf(3, []PullRequest{pull("o/a", 1, "older")}))

	assert.Equal(t, "answered", titles(after.snap.PullRequests)[1])
}
