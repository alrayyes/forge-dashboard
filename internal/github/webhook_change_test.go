package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWebhookChange(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r","default_branch":"main"}`
	const sha = "aaaaaaa000000000000000000000000000000000"
	fact := func(kind dashboard.FactKind, branch, commit string) dashboard.Fact {
		return dashboard.Fact{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: branch, Commit: commit}
	}
	const zero = "0000000000000000000000000000000000000000"
	pushed := func(branch, tip, previous string) dashboard.Fact {
		f := fact(dashboard.FactPush, branch, tip)
		f.Previous = previous

		return f
	}
	change := func(facts ...dashboard.Fact) dashboard.RepoChange {
		return dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main", Facts: facts}
	}
	published := fact(dashboard.FactRelease, "", "")
	published.Tag = "v2"
	draft := change(fact(dashboard.FactRelease, "", ""))
	draft.UnlistedTag = "v2"
	// The release's own details ride along: with no publish time, it is carried
	// as gone.
	draft.Release = &dashboard.ReleaseDelivery{Tag: "v2", Gone: true, Removed: true}
	prerelease := change(fact(dashboard.FactRelease, "", ""))
	prerelease.UnlistedTag = "v2"
	prerelease.Release = &dashboard.ReleaseDelivery{Tag: "v2", Gone: true, Removed: true, Prerelease: true}
	publishedNoTime := change(published)
	publishedNoTime.Release = &dashboard.ReleaseDelivery{Tag: "v2", Gone: true, Removed: true}
	fork := change(fact(dashboard.FactCheck, "", sha))
	fork.Unfiltered = true
	ruled := func(branch, rule string) dashboard.RepoChange {
		f := fact(dashboard.FactBranchRule, branch, "")
		f.Rule = rule

		return change(f)
	}
	relisted := change(fact(dashboard.FactRepository, "", ""))
	relisted.Relisted = true
	deleted := relisted
	deleted.Deleted = true
	stated := func(kind dashboard.FactKind) dashboard.RepoChange {
		c := change(fact(dashboard.FactRepository, "", ""), fact(kind, "", ""))
		c.Relisted = true

		return c
	}
	run := func(status, conclusion, head string) string {
		return `{"action":"x","workflow_run":{"status":"` + status + `","conclusion":"` + conclusion + `","head_sha":"` + sha +
			`","head_branch":"feature","head_repository":{"full_name":"` + head + `"}},` + repo + `}`
	}
	held := change(fact(dashboard.FactCheck, "", sha), fact(dashboard.FactPush, "feature", ""))

	for name, tc := range map[string]struct {
		body string
		want dashboard.RepoChange
	}{
		"push to a branch":       {`{"ref":"refs/heads/a/b","before":"1","after":"2",` + repo + `}`, change(pushed("a/b", "2", "1"))},
		"push of a new branch":   {`{"ref":"refs/heads/new","before":"` + zero + `","after":"2",` + repo + `}`, change(pushed("new", "2", ""))},
		"push deleting a branch": {`{"ref":"refs/heads/old","before":"1","after":"` + zero + `",` + repo + `}`, change(pushed("old", "", "1"))},
		"push of a tag":          {`{"ref":"refs/tags/v1","before":"1","after":"2",` + repo + `}`, change()},
		"release":                {`{"action":"published","release":{"tag_name":"v2","draft":false},` + repo + `}`, publishedNoTime},
		"draft release":          {`{"action":"edited","release":{"tag_name":"v2","draft":true},` + repo + `}`, draft},
		"pre-release":            {`{"action":"published","release":{"tag_name":"v2","prerelease":true},` + repo + `}`, prerelease},
		"advisory":               {`{"action":"created","alert":{"number":1,"security_advisory":{}},` + repo + `}`, change(dashboard.Fact{Kind: dashboard.FactAdvisory, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1})},
		"advisory assigned":      {`{"action":"assignees_changed","alert":{"number":1,"security_advisory":{}},` + repo + `}`, change()},
		"branch protection rule": {`{"action":"created","rule":{"name":"main"},` + repo + `}`, ruled("main", "main")},
		// GitHub doesn't say what an edited rule covered before, so none is named.
		"edited protection rule": {`{"action":"edited","rule":{"name":"scratch"},` + repo + `}`, ruled("", "scratch")},
		"repository renamed":     {`{"action":"renamed","changes":{},"sender":{},"organization":{},"installation":{},"enterprise":{},` + repo + `}`, relisted},
		"repository transferred": {`{"action":"transferred",` + repo + `}`, relisted},
		"repository archived":    {`{"action":"archived",` + repo + `}`, stated(dashboard.FactArchived)},
		"repository unarchived":  {`{"action":"unarchived",` + repo + `}`, stated(dashboard.FactUnarchived)},
		"repository deleted":     {`{"action":"deleted",` + repo + `}`, deleted},
		"branch ruleset":         {`{"action":"edited","repository_ruleset":{"target":"branch"},` + repo + `}`, change(fact(dashboard.FactBranchRule, "", ""))},
		"tag ruleset":            {`{"action":"edited","repository_ruleset":{"target":"tag"},` + repo + `}`, change()},
		"push ruleset":           {`{"action":"edited","repository_ruleset":{"target":"push"},` + repo + `}`, change()},
		"held run":               {run("completed", "action_required", "o/r"), held},
		"requested run":          {run("queued", "", "o/r"), held},
		"run that didn't start":  {run("completed", "startup_failure", "o/r"), held},
		"held run from a fork":   {run("completed", "action_required", "someone/r"), fork},
		"run in progress":        {run("in_progress", "", "o/r"), change()},
		"run that passed":        {run("completed", "success", "o/r"), change()},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, ok := github.WebhookChange([]byte(tc.body))

			assert.True(t, ok)
			assert.Equal(t, tc.want, got)
		})
	}
}

// Every other delivery is refetched as before: nothing is read from it.
func TestWebhookChange_OtherDeliveries(t *testing.T) {
	t.Parallel()

	for _, body := range []string{
		`{"action":"submitted","review":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"created","comment":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"created","pull_request":{},"comment":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"opened","pull_request":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"somethingnew","pull_request":{"number":1},"repository":{"full_name":"o/r"}}`,
		`{"action":"somethingnew","issue":{"number":1},"repository":{"full_name":"o/r"}}`,
		`{"action":"created","check_run":{"head_sha":"aaaaaaa"},"repository":{"full_name":"o/r"}}`,
		`{"action":"edited","repository":{"full_name":"o/r"}}`,
		// Other subjects share a repository delivery's action names.
		`{"action":"deleted","starred_at":null,"sender":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"deleted","label":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"transferred","discussion":{},"changes":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"deleted","hook_id":1,"hook":{},"repository":{"full_name":"o/r"}}`,
		`{"ref":"refs/heads/main","before":"1","after":"2"}`,
		`not json`,
	} {
		_, ok := github.WebhookChange([]byte(body))

		assert.False(t, ok, body)
	}
}

// A pull request or an issue change names its number, and what it did to the
// row. The delivery says nothing else the board may take as fact.
func TestWebhookChange_PullRequestsAndIssues(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r","default_branch":"main"}`
	pull := func(action, merged string) string {
		return `{"action":"` + action + `","pull_request":{"number":4` + merged + `},` + repo + `}`
	}
	issue := func(action string) string {
		return `{"action":"` + action + `","issue":{"number":3},` + repo + `}`
	}
	want := func(kind dashboard.FactKind, number int) dashboard.RepoChange {
		return dashboard.RepoChange{
			Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
			Facts: []dashboard.Fact{{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: number}},
		}
	}

	cases := map[string]struct {
		body string
		want dashboard.RepoChange
	}{
		"pull request opened":      {pull("opened", ""), want(dashboard.FactPullRequestChanged, 4)},
		"pull request pushed to":   {pull("synchronize", ""), want(dashboard.FactPullRequestChanged, 4)},
		"pull request labeled":     {pull("labeled", ""), want(dashboard.FactPullRequestChanged, 4)},
		"pull request merged":      {pull("closed", `,"merged":true`), want(dashboard.FactPullRequestMerged, 4)},
		"pull request not merged":  {pull("closed", `,"merged":false`), want(dashboard.FactPullRequestClosed, 4)},
		"closed, merge not stated": {pull("closed", ""), want(dashboard.FactPullRequestMerged, 4)},
		"pull request reopened":    {pull("reopened", ""), want(dashboard.FactPullRequestReopened, 4)},
		"issue opened":             {issue("opened"), want(dashboard.FactIssueChanged, 3)},
		"issue labeled":            {issue("labeled"), want(dashboard.FactIssueChanged, 3)},
		"issue edited":             {issue("edited"), want(dashboard.FactIssueChanged, 3)},
		"issue closed":             {issue("closed"), want(dashboard.FactIssueClosed, 3)},
		"issue deleted":            {issue("deleted"), want(dashboard.FactIssueClosed, 3)},
		"issue transferred":        {issue("transferred"), want(dashboard.FactIssueClosed, 3)},
		"issue reopened":           {issue("reopened"), want(dashboard.FactIssueReopened, 3)},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, ok := github.WebhookChange([]byte(tc.body))

			assert.True(t, ok)
			// The description rides along; webhook_item_held_test.go covers it.
			assert.NotNil(t, got.Item)
			got.Item = nil
			// An issue moves a milestone's counts; milestone_test covers it.
			got.MilestonesStale = false
			assert.Equal(t, tc.want, got)
		})
	}
}

func TestWebhookChange_ReviewsAndComments(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r"}`
	tests := map[string]struct {
		body string
		kind dashboard.FactKind
		num  int
	}{
		"review":                    {`{"action":"submitted","pull_request":{"number":4},"review":{},` + repo + `}`, dashboard.FactReview, 4},
		"review comment":            {`{"action":"created","pull_request":{"number":4},"comment":{},` + repo + `}`, dashboard.FactReview, 4},
		"review thread":             {`{"action":"edited","pull_request":{"number":4},"thread":{},` + repo + `}`, dashboard.FactReview, 4},
		"comment on an issue":       {`{"action":"created","issue":{"number":6},"comment":{},` + repo + `}`, dashboard.FactComment, 6},
		"comment on a pull request": {`{"action":"edited","issue":{"number":7,"pull_request":{}},"comment":{},` + repo + `}`, dashboard.FactComment, 7},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := github.WebhookChange([]byte(tt.body))

			require.True(t, ok)
			assert.Equal(t, []dashboard.Fact{{Kind: tt.kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: tt.num}}, got.Facts)
		})
	}
}
