package github

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

// Superseded runs are told apart by workflow id, so every selection of a run's
// workflow has to ask for it. The fake server answers whatever it is asked.
func TestDefaultBranchQueries_AskForTheWorkflowID(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		query      string
		selections int
	}{
		"checkRunFields": {checkRunFields, 1},
		// Its own check suites, and the check runs it takes from checkRunFields.
		"commitChecks":    {commitChecks, 2},
		"newestRunsQuery": {newestRunsQuery, 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tc.selections, strings.Count(tc.query, "workflow { databaseId name }"))
		})
	}
}
