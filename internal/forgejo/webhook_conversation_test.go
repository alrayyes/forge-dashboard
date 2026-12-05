package forgejo_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const when = "2026-12-01T10:00:00Z"

var whenUnix = time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC).Unix()

// Forgejo's review deliveries carry a verdict and no time, and its comment
// deliveries a time. What they state is read into the fact.
func TestReadDelivery_ReviewsAndCommentsStateWhatTheyDecideAndWhen(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"}}`
	tests := map[string]struct {
		event, eventType, action, subject string
		verdict                           dashboard.ReviewVerdict
		at                                int64
	}{
		"approving review": {
			"pull_request_approved", "pull_request_review_approved", "reviewed",
			`"pull_request":{"number":4},"review":{"type":"pull_request_review_approved"}`, dashboard.VerdictApproved, 0,
		},
		"review asking for changes": {
			"pull_request_rejected", "pull_request_review_rejected", "reviewed",
			`"pull_request":{"number":4},"review":{"type":"pull_request_review_rejected"}`, dashboard.VerdictChangesRequested, 0,
		},
		"review that only comments": {
			"pull_request_comment", "pull_request_review_comment", "reviewed",
			`"pull_request":{"number":4},"review":{"type":"pull_request_review_comment"}`, "", 0,
		},
		"new comment": {
			"issue_comment", "issue_comment", "created", `"issue":{"number":4},"comment":{"created_at":"` + when + `"},"is_pull":false`, "", whenUnix,
		},
		"new comment on a pull request": {
			"issue_comment", "pull_request_comment", "created", `"issue":{"number":4},"comment":{"created_at":"` + when + `"},"is_pull":true`, "", whenUnix,
		},
		"edited comment": {
			"issue_comment", "issue_comment", "edited", `"issue":{"number":4},"comment":{"created_at":"` + when + `"},"is_pull":false`, "", 0,
		},
		"deleted comment": {
			"issue_comment", "issue_comment", "deleted", `"issue":{"number":4},"comment":{"created_at":"` + when + `"},"is_pull":false`, "", 0,
		},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			h := http.Header{}
			h.Set("X-Forgejo-Event", tc.event)
			h.Set("X-Forgejo-Event-Type", tc.eventType)

			d := forgejo.ReadDelivery(h, []byte(`{"action":"`+tc.action+`",`+tc.subject+`,`+repo+`}`))

			require.NotNil(t, d.Change)
			require.Len(t, d.Change.Facts, 1)
			assert.Equal(t, tc.verdict, d.Change.Facts[0].Verdict)
			assert.Equal(t, tc.at, d.Change.Facts[0].At)
		})
	}
}
