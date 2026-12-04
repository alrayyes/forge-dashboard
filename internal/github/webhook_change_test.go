package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

func TestWebhookChange(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"full_name":"o/r","default_branch":"main"}`
	const sha = "aaaaaaa000000000000000000000000000000000"
	fact := func(kind dashboard.FactKind, branch, commit string) dashboard.Fact {
		return dashboard.Fact{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: branch, Commit: commit}
	}
	change := func(facts ...dashboard.Fact) dashboard.RepoChange {
		return dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main", Facts: facts}
	}
	draft := change(fact(dashboard.FactRelease, "", ""))
	draft.UnlistedTag = "v2"
	fork := change(fact(dashboard.FactCheck, "", sha))
	fork.Unfiltered = true
	relisted := change()
	relisted.Relisted = true
	run := func(status, conclusion, head string) string {
		return `{"action":"x","workflow_run":{"status":"` + status + `","conclusion":"` + conclusion + `","head_sha":"` + sha +
			`","head_branch":"feature","head_repository":{"full_name":"` + head + `"}},` + repo + `}`
	}
	held := change(fact(dashboard.FactCheck, "", sha), fact(dashboard.FactPush, "feature", ""))
	numbered := func(kind dashboard.FactKind, number int) dashboard.RepoChange {
		f := fact(kind, "", "")
		f.Number = number

		return change(f)
	}

	for name, tc := range map[string]struct {
		body string
		want dashboard.RepoChange
	}{
		"push to a branch":       {`{"ref":"refs/heads/a/b","before":"1","after":"2",` + repo + `}`, change(fact(dashboard.FactPush, "a/b", ""))},
		"push of a tag":          {`{"ref":"refs/tags/v1","before":"1","after":"2",` + repo + `}`, change()},
		"release":                {`{"action":"published","release":{"tag_name":"v2","draft":false},` + repo + `}`, change(fact(dashboard.FactRelease, "", ""))},
		"draft release":          {`{"action":"edited","release":{"tag_name":"v2","draft":true},` + repo + `}`, draft},
		"pre-release":            {`{"action":"published","release":{"tag_name":"v2","prerelease":true},` + repo + `}`, draft},
		"advisory":               {`{"action":"created","alert":{"number":1,"security_advisory":{}},` + repo + `}`, change(fact(dashboard.FactAdvisory, "", ""))},
		"advisory assigned":      {`{"action":"assignees_changed","alert":{"number":1,"security_advisory":{}},` + repo + `}`, change()},
		"branch protection rule": {`{"action":"created","rule":{"name":"main"},` + repo + `}`, change(fact(dashboard.FactBranchRule, "main", ""))},
		// GitHub doesn't say what an edited rule covered before, so none is named.
		"edited protection rule": {`{"action":"edited","rule":{"name":"scratch"},` + repo + `}`, change(fact(dashboard.FactBranchRule, "", ""))},
		"repository renamed":     {`{"action":"renamed","changes":{},"sender":{},"organization":{},"installation":{},"enterprise":{},` + repo + `}`, relisted},
		"repository transferred": {`{"action":"transferred",` + repo + `}`, relisted},
		"repository archived":    {`{"action":"archived",` + repo + `}`, relisted},
		"repository unarchived":  {`{"action":"unarchived",` + repo + `}`, relisted},
		"repository deleted":     {`{"action":"deleted",` + repo + `}`, relisted},
		"branch ruleset":         {`{"action":"edited","repository_ruleset":{"target":"branch"},` + repo + `}`, change(fact(dashboard.FactBranchRule, "", ""))},
		"tag ruleset":            {`{"action":"edited","repository_ruleset":{"target":"tag"},` + repo + `}`, change()},
		"push ruleset":           {`{"action":"edited","repository_ruleset":{"target":"push"},` + repo + `}`, change()},
		"held run":               {run("completed", "action_required", "o/r"), held},
		"requested run":          {run("queued", "", "o/r"), held},
		"run that didn't start":  {run("completed", "startup_failure", "o/r"), held},
		"held run from a fork":   {run("completed", "action_required", "someone/r"), fork},
		"run in progress":        {run("in_progress", "", "o/r"), change()},
		"run that passed":        {run("completed", "success", "o/r"), change()},
		"review submitted":       {`{"action":"submitted","review":{"state":"approved"},"pull_request":{"number":4},` + repo + `}`, numbered(dashboard.FactReview, 4)},
		"review dismissed":       {`{"action":"dismissed","review":{},"pull_request":{"number":4},` + repo + `}`, numbered(dashboard.FactReview, 4)},
		"review comment":         {`{"action":"created","comment":{},"pull_request":{"number":5},` + repo + `}`, numbered(dashboard.FactReview, 5)},
		"review comment deleted": {`{"action":"deleted","comment":{},"pull_request":{"number":5},` + repo + `}`, numbered(dashboard.FactReview, 5)},
		"review thread resolved": {`{"action":"resolved","thread":{},"pull_request":{"number":6},` + repo + `}`, numbered(dashboard.FactReview, 6)},
		"comment on an issue":    {`{"action":"created","comment":{},"issue":{"number":7},` + repo + `}`, numbered(dashboard.FactComment, 7)},
		"comment deleted":        {`{"action":"deleted","comment":{},"issue":{"number":7},` + repo + `}`, numbered(dashboard.FactComment, 7)},
		"comment on a pull request": {
			`{"action":"edited","comment":{},"issue":{"number":8,"pull_request":{}},` + repo + `}`, numbered(dashboard.FactComment, 8),
		},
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
		`{"action":"synchronize","pull_request":{"number":1},"before":"1","after":"2","repository":{"full_name":"o/r"}}`,
		`{"action":"created","check_run":{"head_sha":"aaaaaaa"},"repository":{"full_name":"o/r"}}`,
		`{"action":"edited","repository":{"full_name":"o/r"}}`,
		`{"action":"transferred","issue":{"number":1},"repository":{"full_name":"o/r"}}`,
		// A review or comment with no number to name, or on no issue or pull request.
		`{"action":"submitted","review":{},"pull_request":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"created","comment":{},"issue":{"number":0},"repository":{"full_name":"o/r"}}`,
		`{"action":"created","comment":{},"repository":{"full_name":"o/r"}}`,
		// Other subjects share a repository delivery's action names.
		`{"action":"deleted","starred_at":null,"sender":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"deleted","label":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"deleted","milestone":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"transferred","discussion":{},"changes":{},"repository":{"full_name":"o/r"}}`,
		`{"action":"deleted","hook_id":1,"hook":{},"repository":{"full_name":"o/r"}}`,
		`{"ref":"refs/heads/main","before":"1","after":"2"}`,
		`not json`,
	} {
		_, ok := github.WebhookChange([]byte(body))

		assert.False(t, ok, body)
	}
}
