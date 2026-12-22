package github_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const milestoneRepo = `"repository":{"full_name":"o/r","default_branch":"main"}`

func milestoneDelivery(action, state string) string {
	return `{"action":"` + action + `","milestone":{"number":3,"title":"v1","description":"The first.","state":"` + state +
		`","due_on":"2026-12-31T00:00:00Z","html_url":"https://github.com/o/r/milestone/3",` +
		`"updated_at":"2026-11-30T12:00:00Z","open_issues":2,"closed_issues":5},` + milestoneRepo + `}`
}

// A milestone delivery carries the milestone as it now is, for the milestones
// list to keep without a forge read.
func TestWebhookChange_Milestone(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		body    string
		state   dashboard.MilestoneState
		removed bool
	}{
		"created": {milestoneDelivery("created", "open"), dashboard.MilestoneOpen, false},
		"edited":  {milestoneDelivery("edited", "open"), dashboard.MilestoneOpen, false},
		"closed":  {milestoneDelivery("closed", "closed"), dashboard.MilestoneClosed, false},
		"opened":  {milestoneDelivery("opened", "open"), dashboard.MilestoneOpen, false},
		"deleted": {milestoneDelivery("deleted", "open"), dashboard.MilestoneOpen, true},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, ok := github.WebhookChange([]byte(tc.body))

			require.True(t, ok)
			assert.Equal(t, dashboard.RepoChange{
				Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
				Milestone: &dashboard.MilestoneDelivery{
					Number: 3, Title: "v1", Description: "The first.", State: tc.state, DueOn: "2026-12-31",
					URL: "https://github.com/o/r/milestone/3", UpdatedAt: "2026-11-30T12:00:00Z", Removed: tc.removed,
				},
			}, got)
		})
	}
}

// The delivery still has the repository read, as it did before the milestone
// was kept: issue rows show the milestone's title and due date.
func TestReadDelivery_Milestone_StillRefetches(t *testing.T) {
	t.Parallel()
	h := http.Header{}
	h.Set("X-GitHub-Event", "milestone")

	d := github.ReadDelivery(h, []byte(milestoneDelivery("edited", "open")))

	require.NotNil(t, d.Change)
	assert.Nil(t, d.Unknown)
	assert.True(t, d.UnnamedItems)
}

// An issue opened, closed or moved to another milestone changes a milestone's
// counts, which no delivery states, so the repository's list is read again.
func TestWebhookChange_IssueMarksMilestonesStale(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"opened", "closed", "milestoned", "demilestoned", "deleted", "reopened"} {
		got, ok := github.WebhookChange([]byte(`{"action":"` + action + `","issue":{"number":3},` + milestoneRepo + `}`))

		require.True(t, ok, action)
		assert.True(t, got.MilestonesStale, action)
	}
	pull, _ := github.WebhookChange([]byte(`{"action":"opened","pull_request":{"number":3},` + milestoneRepo + `}`))
	comment, _ := github.WebhookChange([]byte(`{"action":"created","issue":{"number":3},"comment":{},` + milestoneRepo + `}`))
	assert.False(t, pull.MilestonesStale, "issue counts leave pull requests out")
	assert.False(t, comment.MilestonesStale)
}
