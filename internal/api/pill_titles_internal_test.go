package api

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A mention may name a pull request, whose title the board holds too (#4326).
func TestResolveTitles_AMentionedPullRequestGetsItsTitle(t *testing.T) {
	t.Parallel()

	mention := func(repo string, number int) mentionedIssue {
		var m mentionedIssue
		m.Repo, m.Number = repo, number

		return m
	}
	var pr pullRequestView
	pr.Forge, pr.Repo, pr.Number = dashboard.ForgeGitHub, "o/a", 1
	pr.MentionsIssues = []mentionedIssue{mention("O/A", 2), mention("o/a", 3)}
	prs := []pullRequestView{pr}
	held := []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 2, Title: "Add the thing"}}

	resolveTitles(prs, nil, held)

	assert.Equal(t, "Add the thing", prs[0].MentionsIssues[0].Title)
	assert.Empty(t, prs[0].MentionsIssues[1].Title)
}

// Forgejo's closing keywords are read from the description, so "Fixes #2" may
// name a pull request. GitHub's closing list holds issues only (#9028).
func TestResolveTitles_AClosingEntrySaysWhatKindItsTargetIs(t *testing.T) {
	t.Parallel()

	view := func(forge dashboard.Forge) pullRequestView {
		pr := dashboard.PullRequest{Forge: forge, Repo: "o/a", Number: 1}
		for _, n := range []int{2, 3, 4} {
			pr.ClosesIssues = append(pr.ClosesIssues, dashboard.IssueRef{Repo: "o/a", Number: n})
		}

		return pullRequestView{PullRequest: pr, ClosesIssues: closingIssues(pr)}
	}
	for forge, unheld := range map[dashboard.Forge]string{
		dashboard.ForgeForgejo: "",
		dashboard.ForgeGitHub:  "issue",
	} {
		prs := []pullRequestView{view(forge)}
		held := []dashboard.PullRequest{{Forge: forge, Repo: "o/a", Number: 2}}
		issues := []dashboard.Issue{{Forge: forge, Repo: "o/a", Number: 3}}

		resolveTitles(prs, issues, held)

		got := prs[0].ClosesIssues
		assert.Equal(t, "pullRequest", got[0].Kind, forge)
		assert.Equal(t, "issue", got[1].Kind, forge)
		assert.Equal(t, unheld, got[2].Kind, forge)
	}
}

// A mention's address names an issue either way, so the kind of what it points
// at is said for what the board holds, and only for that (#9028).
func TestResolveTitles_AMentionSaysWhatKindTheBoardHolds(t *testing.T) {
	t.Parallel()

	mention := func(number int) mentionedIssue {
		var m mentionedIssue
		m.Repo, m.Number = "o/a", number

		return m
	}
	var pr pullRequestView
	pr.Forge, pr.Repo, pr.Number = dashboard.ForgeGitHub, "o/a", 1
	pr.MentionsIssues = []mentionedIssue{mention(2), mention(3), mention(4)}
	pr.RefsIssues = []mentionedIssue{mention(2)}
	prs := []pullRequestView{pr}
	held := []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 2}}
	issues := []dashboard.Issue{{Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 3}}

	resolveTitles(prs, issues, held)

	assert.Equal(t, "pullRequest", prs[0].MentionsIssues[0].Kind)
	assert.Equal(t, "issue", prs[0].MentionsIssues[1].Kind)
	assert.Empty(t, prs[0].MentionsIssues[2].Kind)
	assert.Equal(t, "pullRequest", prs[0].RefsIssues[0].Kind)
}
