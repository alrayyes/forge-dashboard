package github_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A comment or review delivery states which comment it is: its id, author,
// body, time and kind, and whether it was created, edited or deleted. The time
// in At stays what it was, set only for a new comment and a verdict.
func TestReadDelivery_CommentsCarryWhatWasWritten(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}`
	const when = "2026-12-01T10:00:00Z"
	at := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC).Unix()
	comment := `"comment":{"id":901,"user":{"login":"ana"},"body":"looks good","created_at":"` + when + `"}`
	review := `"review":{"id":77,"user":{"login":"bo"},"state":"commented","body":"a note","submitted_at":"` + when + `"}`
	tests := map[string]struct {
		event, action, subject string
		want                   dashboard.CommentFact
	}{
		"new comment": {
			"issue_comment", "created", comment + `,"issue":{"number":7}`,
			dashboard.CommentFact{ID: "901", Author: "ana", Body: "looks good", At: at, Kind: dashboard.CommentConversation, Write: dashboard.WriteCreated},
		},
		"edited comment": {
			"issue_comment", "edited", comment + `,"issue":{"number":7}`,
			dashboard.CommentFact{ID: "901", Author: "ana", Body: "looks good", At: at, Kind: dashboard.CommentConversation, Write: dashboard.WriteEdited},
		},
		"deleted comment": {
			"issue_comment", "deleted", comment + `,"issue":{"number":7}`,
			dashboard.CommentFact{ID: "901", Author: "ana", Body: "looks good", At: at, Kind: dashboard.CommentConversation, Write: dashboard.WriteDeleted},
		},
		"comment on a pull request": {
			"issue_comment", "created", comment + `,"issue":{"number":7,"pull_request":{}}`,
			dashboard.CommentFact{ID: "901", Author: "ana", Body: "looks good", At: at, Kind: dashboard.CommentConversation, Write: dashboard.WriteCreated},
		},
		"comment on code": {
			"pull_request_review_comment", "created", comment + `,"pull_request":{"number":5}`,
			dashboard.CommentFact{ID: "901", Author: "ana", Body: "looks good", At: at, Kind: dashboard.CommentOnCode, Write: dashboard.WriteCreated},
		},
		"submitted review that only comments": {
			"pull_request_review", "submitted", review + `,"pull_request":{"number":5}`,
			dashboard.CommentFact{ID: "77", Author: "bo", Body: "a note", At: at, Kind: dashboard.CommentReview, Write: dashboard.WriteCreated},
		},
		"dismissed review": {
			"pull_request_review", "dismissed", review + `,"pull_request":{"number":5}`,
			dashboard.CommentFact{ID: "77", Author: "bo", Body: "a note", At: at, Kind: dashboard.CommentReview},
		},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := delivery(tc.event, `{"action":"`+tc.action+`",`+tc.subject+`,`+repo+`}`)

			if assert.NotNil(t, d.Change) && assert.Len(t, d.Change.Facts, 1) {
				assert.Equal(t, tc.want, d.Change.Facts[0].Comment)
			}
		})
	}
}

// A body with no id names no comment, so the fact carries none.
func TestReadDelivery_CommentWithoutAnIDCarriesNothing(t *testing.T) {
	t.Parallel()

	d := delivery("issue_comment", `{"action":"created","comment":{"body":"x"},"issue":{"number":7},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`)

	if assert.NotNil(t, d.Change) && assert.Len(t, d.Change.Facts, 1) {
		assert.Equal(t, dashboard.CommentFact{}, d.Change.Facts[0].Comment)
	}
}

// A review's text must not date the row: its time stays out of At, which only
// a verdict or a new comment sets.
func TestReadDelivery_CommentOnlyReviewStatesNoTime(t *testing.T) {
	t.Parallel()

	d := delivery("pull_request_review", `{"action":"submitted","review":{"id":77,"state":"commented","body":"n","submitted_at":"2026-12-01T10:00:00Z"},"pull_request":{"number":5},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`)

	if assert.NotNil(t, d.Change) && assert.Len(t, d.Change.Facts, 1) {
		assert.Zero(t, d.Change.Facts[0].At)
	}
}
