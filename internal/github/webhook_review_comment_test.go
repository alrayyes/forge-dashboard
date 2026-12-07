package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// Each review and comment event GitHub sends is read into a fact naming the
// pull request or issue it is on, and is no unknown event. Applying the fact
// reaches the rows the design's table lists (dashboard's TestReport tests).
func TestReadDelivery_ReviewsAndComments(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}`
	tests := []struct {
		event, action, subject string
		kind                   dashboard.FactKind
		number                 int
		thread                 dashboard.ThreadState
	}{
		{"pull_request_review", "submitted", `"review":{},"pull_request":{"number":4}`, dashboard.FactReview, 4, ""},
		{"pull_request_review", "edited", `"review":{},"pull_request":{"number":4}`, dashboard.FactReview, 4, ""},
		{"pull_request_review", "dismissed", `"review":{},"pull_request":{"number":4}`, dashboard.FactReview, 4, ""},
		{"pull_request_review_comment", "created", `"comment":{},"pull_request":{"number":5}`, dashboard.FactReview, 5, ""},
		{"pull_request_review_comment", "edited", `"comment":{},"pull_request":{"number":5}`, dashboard.FactReview, 5, ""},
		{"pull_request_review_comment", "deleted", `"comment":{},"pull_request":{"number":5}`, dashboard.FactReview, 5, ""},
		{"pull_request_review_thread", "resolved", `"thread":{},"pull_request":{"number":6}`, dashboard.FactReview, 6, dashboard.ThreadResolved},
		{"pull_request_review_thread", "unresolved", `"thread":{},"pull_request":{"number":6}`, dashboard.FactReview, 6, dashboard.ThreadUnresolved},
		{"issue_comment", "created", `"comment":{},"issue":{"number":7}`, dashboard.FactComment, 7, ""},
		{"issue_comment", "edited", `"comment":{},"issue":{"number":7}`, dashboard.FactComment, 7, ""},
		{"issue_comment", "deleted", `"comment":{},"issue":{"number":7}`, dashboard.FactComment, 7, ""},
		{"issue_comment", "pinned", `"comment":{},"issue":{"number":7}`, dashboard.FactComment, 7, ""},
		{"issue_comment", "unpinned", `"comment":{},"issue":{"number":7}`, dashboard.FactComment, 7, ""},
		{"issue_comment", "created", `"comment":{},"issue":{"number":8,"pull_request":{}}`, dashboard.FactComment, 8, ""},
	}
	for _, tc := range tests {
		t.Run(tc.event+" "+tc.action, func(t *testing.T) {
			t.Parallel()
			d := delivery(tc.event, `{"action":"`+tc.action+`",`+tc.subject+`,`+repo+`}`)

			assert.Nil(t, d.Unknown)
			assert.Equal(t, &dashboard.RepoChange{
				Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
				Facts: []dashboard.Fact{{Kind: tc.kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: tc.number, Thread: tc.thread}},
			}, d.Change)
		})
	}
}

// A body that names no number can't say which row moved, so nothing is read
// from it and the repository is fetched as before.
func TestReadDelivery_ReviewWithoutANumberIsFetched(t *testing.T) {
	t.Parallel()

	d := delivery("pull_request_review", `{"action":"submitted","review":{},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`)

	assert.Nil(t, d.Change)
	assert.Nil(t, d.Unknown)
}
