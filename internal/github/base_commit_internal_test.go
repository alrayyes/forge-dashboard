package github

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMapPullRequest_ReadsTheCommitTheBaseBranchIsAt(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ node, want string }{
		"the base branch's tip":   {`{"baseRef":{"target":{"oid":"abc123"}}}`, "abc123"},
		"a base branch that went": {`{"baseRef":null}`, ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var node graphqlPullRequest
			require.NoError(t, json.Unmarshal([]byte(tc.node), &node))

			assert.Equal(t, tc.want, mapPullRequest("o/a", node).BaseSHA)
		})
	}
}

func TestPullRequestQueries_AskForTheBaseBranchTip(t *testing.T) {
	t.Parallel()
	for name, query := range map[string]string{
		"every repository":   reposQuery,
		"installation repos": appRepoFields,
		"one repository":     repoQuery,
		"a further page":     pullRequestsPageQuery,
	} {
		assert.Contains(t, query, "baseRef { target { oid } }", name)
	}
}
