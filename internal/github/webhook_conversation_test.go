package github_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const when = "2026-12-01T10:00:00Z"

var whenUnix = time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC).Unix()

// What a delivery states about a review or a comment is read into the fact, in
// no forge's words, so a later read can be set against it.
func TestReadDelivery_ReviewsAndCommentsStateWhatTheyDecideAndWhen(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}`
	tests := map[string]struct {
		event, action, subject string
		verdict                dashboard.ReviewVerdict
		at                     int64
	}{
		"approving review": {
			"pull_request_review", "submitted", `"review":{"state":"approved","submitted_at":"` + when + `"},"pull_request":{"number":4}`,
			dashboard.VerdictApproved, whenUnix,
		},
		"review asking for changes": {
			"pull_request_review", "submitted", `"review":{"state":"changes_requested","submitted_at":"` + when + `"},"pull_request":{"number":4}`,
			dashboard.VerdictChangesRequested, whenUnix,
		},
		"review that only comments": {
			"pull_request_review", "submitted", `"review":{"state":"commented","submitted_at":"` + when + `"},"pull_request":{"number":4}`, "", 0,
		},
		"edited review": {
			"pull_request_review", "edited", `"review":{"state":"approved","submitted_at":"` + when + `"},"pull_request":{"number":4}`, "", 0,
		},
		"dismissed review": {
			"pull_request_review", "dismissed", `"review":{"state":"dismissed","submitted_at":"` + when + `"},"pull_request":{"number":4}`, "", 0,
		},
		"new diff comment": {
			"pull_request_review_comment", "created", `"comment":{"created_at":"` + when + `"},"pull_request":{"number":4}`, "", whenUnix,
		},
		"edited diff comment": {
			"pull_request_review_comment", "edited", `"comment":{"created_at":"` + when + `"},"pull_request":{"number":4}`, "", 0,
		},
		"new conversation comment": {
			"issue_comment", "created", `"comment":{"created_at":"` + when + `"},"issue":{"number":4}`, "", whenUnix,
		},
		"deleted conversation comment": {
			"issue_comment", "deleted", `"comment":{"created_at":"` + when + `"},"issue":{"number":4}`, "", 0,
		},
		"time that can't be read": {
			"issue_comment", "created", `"comment":{"created_at":"yesterday"},"issue":{"number":4}`, "", 0,
		},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := delivery(tc.event, `{"action":"`+tc.action+`",`+tc.subject+`,`+repo+`}`)

			require.NotNil(t, d.Change)
			require.Len(t, d.Change.Facts, 1)
			assert.Equal(t, tc.verdict, d.Change.Facts[0].Verdict)
			assert.Equal(t, tc.at, d.Change.Facts[0].At)
		})
	}
}
