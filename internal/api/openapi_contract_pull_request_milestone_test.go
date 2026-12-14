package api_test

import (
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A pull request's milestone carries the issue-only counts a row's progress
// fill needs, optional because they're left out while unknown.
func TestContract_PullRequestMilestoneListsTheIssueCounts(t *testing.T) {
	t.Parallel()

	doc, err := openapi3.NewLoader().LoadFromFile("../../api/openapi.yaml")
	require.NoError(t, err)
	milestone := doc.Components.Schemas["PullRequestMilestone"].Value

	assert.Contains(t, milestone.Properties, "openCount")
	assert.Contains(t, milestone.Properties, "closedCount")
	assert.ElementsMatch(t, []string{"number", "title"}, milestone.Required)
}
