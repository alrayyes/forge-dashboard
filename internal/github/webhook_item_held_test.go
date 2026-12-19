package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const heldItemRepo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}`

// A pull request delivery carries the description the dialog shows, so it can
// open with no forge read.
func TestReadDelivery_APullRequestCarriesItsDescription(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"opened", "edited", "closed", "reopened", "synchronize", "labeled"} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()
			d := delivery("pull_request", `{"action":"`+action+`","pull_request":{"number":7,"title":"t","body":"## Why","updated_at":"`+when+`"},`+heldItemRepo+`}`)

			require.NotNil(t, d.Change)
			require.NotNil(t, d.Change.Item)
			assert.Equal(t, dashboard.ItemPullRequest, d.Change.Item.Row)
			assert.Equal(t, 7, d.Change.Item.Number)
			assert.Equal(t, "## Why", d.Change.Item.Body)
			assert.NotZero(t, d.Change.Item.At)
			assert.False(t, d.Change.Item.Gone)
		})
	}
}

func TestReadDelivery_AnIssueCarriesItsDescriptionAndState(t *testing.T) {
	t.Parallel()

	for action, state := range map[string]dashboard.IssueState{"opened": "open", "edited": "open", "closed": "closed", "reopened": "open"} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()
			d := delivery("issues", `{"action":"`+action+`","issue":{"number":3,"body":"It breaks.","state":"`+string(state)+`","updated_at":"`+when+`"},`+heldItemRepo+`}`)

			require.NotNil(t, d.Change)
			require.NotNil(t, d.Change.Item)
			assert.Equal(t, dashboard.ItemIssueRow, d.Change.Item.Row)
			assert.Equal(t, 3, d.Change.Item.Number)
			assert.Equal(t, "It breaks.", d.Change.Item.Body)
			assert.Equal(t, state, d.Change.Item.State)
			assert.False(t, d.Change.Item.Gone)
		})
	}
}

func TestReadDelivery_ADeletedOrTransferredIssueIsCarriedAsGone(t *testing.T) {
	t.Parallel()

	for _, action := range []string{"deleted", "transferred"} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()
			d := delivery("issues", `{"action":"`+action+`","issue":{"number":3,"body":"x","state":"open"},`+heldItemRepo+`}`)

			require.NotNil(t, d.Change)
			require.NotNil(t, d.Change.Item)
			assert.True(t, d.Change.Item.Gone)
		})
	}
}

// A comment or a review names the subject but says nothing of its description.
func TestReadDelivery_ACommentCarriesNoDescription(t *testing.T) {
	t.Parallel()

	d := delivery("issue_comment", `{"action":"created","issue":{"number":3,"body":"x","state":"open"},"comment":{"body":"hi"},`+heldItemRepo+`}`)

	require.NotNil(t, d.Change)
	assert.Nil(t, d.Change.Item)
}

// A delivery names when the item was opened, so the dashboard can tell a thread
// it has seen from the start from one that began before it ran.
func TestReadDelivery_AnItemCarriesWhenItWasOpened(t *testing.T) {
	t.Parallel()

	pr := delivery("pull_request", `{"action":"edited","pull_request":{"number":7,"title":"t","body":"b","created_at":"2026-12-09T09:00:00Z","updated_at":"`+when+`"},`+heldItemRepo+`}`)
	issue := delivery("issues", `{"action":"edited","issue":{"number":3,"body":"b","state":"open","created_at":"2026-12-09T09:00:00Z","updated_at":"`+when+`"},`+heldItemRepo+`}`)

	require.NotNil(t, pr.Change.Item)
	require.NotNil(t, issue.Change.Item)
	assert.Equal(t, int64(1796806800), pr.Change.Item.Created)
	assert.Equal(t, int64(1796806800), issue.Change.Item.Created)
}
