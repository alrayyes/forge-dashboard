package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// A full read that could not list one part of a repo (#5303) leaves that part
// open to an older read and closes the parts it did list.

// fullReadFailing is a full read numbered seq that listed o/a's pull request 1
// as "full" but could not read the parts failed names.
func fullReadFailing(seq uint64, failed FailedRepo) fullRead {
	failed.FullName = "o/a"
	read := readOfAll(pull("o/a", 1, "full"), pull("o/b", 2, "full"))
	read.result.FailedRepos = []FailedRepo{failed}

	return fullRead{seq: seq, forges: []forgeRead{read}}
}

func TestApply_AnOlderRepoReadKeepsThePullRequestsAFullReadListedWhenItsIssuesFailed(t *testing.T) {
	t.Parallel()
	full := applyAll(applyBoard(), fullReadFailing(5, FailedRepo{Issues: true}))

	read := repoReadOf(3, pull("o/a", 1, "older"), pull("o/a", 6, "older"))
	read.issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7}}
	after := applyAll(full, read)

	assert.Equal(t, map[int]string{1: "full", 2: "full"}, titles(after.snap.PullRequests))
	assert.Equal(t, read.issues, after.snap.Issues)
}

func TestApply_AnOlderRepoReadKeepsTheIssuesAFullReadListedWhenItsPullRequestsFailed(t *testing.T) {
	t.Parallel()
	full := applyAll(applyBoard(), fullReadFailing(5, FailedRepo{PullRequests: true}))

	read := repoReadOf(3, pull("o/a", 6, "older"))
	read.issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7}}
	after := applyAll(full, read)

	assert.Equal(t, "older", titles(after.snap.PullRequests)[6])
	assert.Empty(t, after.snap.Issues)
}

func TestApply_AnOlderPollChangesNothingOfAPullRequestAFullReadListedWhenItsIssuesFailed(t *testing.T) {
	t.Parallel()
	full := applyAll(applyBoard(), fullReadFailing(5, FailedRepo{Issues: true}))

	after, eff := apply(full, pollOf(3, []PullRequest{pull("o/a", 1, "polled")}), applyNow)

	assert.False(t, eff.wrote)
	assert.Equal(t, full.snap, after.snap)
}

func TestApply_AnOlderRepoReadChangesNothingOfARepoAFullReadListedWhole(t *testing.T) {
	t.Parallel()
	full := applyAll(applyBoard(), fullReadFailing(5, FailedRepo{}))

	after, eff := apply(full, repoReadOf(3, pull("o/a", 6, "older")), applyNow)

	assert.False(t, eff.wrote)
	assert.Equal(t, full.snap, after.snap)
}

// A later full read that could not list the pull requests does not reopen them
// to a read older than the earlier full read that did.
func TestApply_AReadOlderThanTheLastFullReadThatListedAPartStaysShutToIt(t *testing.T) {
	t.Parallel()
	full := applyAll(applyBoard(), fullReadFailing(4, FailedRepo{}), fullReadFailing(6, FailedRepo{PullRequests: true}))

	after := applyAll(full, repoReadOf(3, pull("o/a", 6, "older")))

	assert.NotContains(t, titles(after.snap.PullRequests), 6)
}
