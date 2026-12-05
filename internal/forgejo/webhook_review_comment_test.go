package forgejo_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
)

// Each review and comment type Forgejo sends is read into a fact naming the
// pull request or issue it is on, and is no unknown event. Applying the fact
// reaches the rows the design's table lists (dashboard's TestReport tests).
func TestReadDelivery_ReviewsAndComments(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"}}`
	tests := []struct {
		event, eventType, action, subject string
		kind                              dashboard.FactKind
		number                            int
	}{
		{"pull_request_approved", "pull_request_review_approved", "reviewed", `"pull_request":{"number":4},"review":{"type":"pull_request_review_approved"}`, dashboard.FactReview, 4},
		{"pull_request_rejected", "pull_request_review_rejected", "reviewed", `"pull_request":{"number":4},"review":{"type":"pull_request_review_rejected"}`, dashboard.FactReview, 4},
		{"pull_request_comment", "pull_request_review_comment", "reviewed", `"pull_request":{"number":5},"review":{"type":"pull_request_review_comment"}`, dashboard.FactReview, 5},
		{"issue_comment", "issue_comment", "created", `"issue":{"number":7},"comment":{},"is_pull":false`, dashboard.FactComment, 7},
		{"issue_comment", "issue_comment", "edited", `"issue":{"number":7},"comment":{},"is_pull":false`, dashboard.FactComment, 7},
		{"issue_comment", "issue_comment", "deleted", `"issue":{"number":7},"comment":{},"is_pull":false`, dashboard.FactComment, 7},
		{"issue_comment", "pull_request_comment", "created", `"issue":{"number":8},"comment":{},"is_pull":true`, dashboard.FactComment, 8},
		{"issue_comment", "pull_request_comment", "edited", `"issue":{"number":8},"comment":{},"is_pull":true`, dashboard.FactComment, 8},
		{"issue_comment", "pull_request_comment", "deleted", `"issue":{"number":8},"comment":{},"is_pull":true`, dashboard.FactComment, 8},
	}
	for _, tc := range tests {
		t.Run(tc.eventType+" "+tc.action, func(t *testing.T) {
			t.Parallel()
			h := http.Header{}
			h.Set("X-Forgejo-Event", tc.event)
			h.Set("X-Forgejo-Event-Type", tc.eventType)

			d := forgejo.ReadDelivery(h, []byte(`{"action":"`+tc.action+`",`+tc.subject+`,`+repo+`}`))

			assert.Nil(t, d.Unknown)
			// What a delivery states is pinned in webhook_conversation_test.go.
			for i := range d.Change.Facts {
				d.Change.Facts[i].Verdict = ""
			}
			assert.Equal(t, &dashboard.RepoChange{
				Forge: dashboard.ForgeForgejo, Repo: "o/r", DefaultBranch: "main",
				Facts: []dashboard.Fact{{Kind: tc.kind, Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: tc.number}},
			}, d.Change)
		})
	}
}
