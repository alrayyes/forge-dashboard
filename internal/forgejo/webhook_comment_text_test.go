package forgejo_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A comment delivery states which comment it is: its id, author, body, time
// and whether it was created, edited or deleted. A review delivery states its
// author and text, and no id or time, since Forgejo sends neither.
func TestReadDelivery_CommentsCarryWhatWasWritten(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"}}`
	comment := `"comment":{"id":901,"user":{"login":"ana"},"body":"looks good","created_at":"` + when + `"}`
	tests := map[string]struct {
		event, eventType, action, subject string
		want                              dashboard.CommentFact
	}{
		"new comment": {
			"issue_comment", "issue_comment", "created", comment + `,"issue":{"number":4},"is_pull":false`,
			dashboard.CommentFact{ID: "901", Author: "ana", Body: "looks good", At: whenUnix, Kind: dashboard.CommentConversation, Write: dashboard.WriteCreated},
		},
		"comment on a pull request": {
			"issue_comment", "pull_request_comment", "created", comment + `,"issue":{"number":4},"is_pull":true`,
			dashboard.CommentFact{ID: "901", Author: "ana", Body: "looks good", At: whenUnix, Kind: dashboard.CommentConversation, Write: dashboard.WriteCreated},
		},
		"edited comment": {
			"issue_comment", "issue_comment", "edited", comment + `,"issue":{"number":4},"is_pull":false`,
			dashboard.CommentFact{ID: "901", Author: "ana", Body: "looks good", At: whenUnix, Kind: dashboard.CommentConversation, Write: dashboard.WriteEdited},
		},
		"deleted comment": {
			"issue_comment", "issue_comment", "deleted", comment + `,"issue":{"number":4},"is_pull":false`,
			dashboard.CommentFact{ID: "901", Author: "ana", Body: "looks good", At: whenUnix, Kind: dashboard.CommentConversation, Write: dashboard.WriteDeleted},
		},
		"review": {
			"pull_request_comment", "pull_request_review_comment", "reviewed",
			`"pull_request":{"number":4},"review":{"type":"pull_request_review_comment","content":"a note"},"sender":{"login":"bo"}`,
			dashboard.CommentFact{Author: "bo", Body: "a note", Kind: dashboard.CommentReview, Write: dashboard.WriteCreated},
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
			assert.Equal(t, tc.want, d.Change.Facts[0].Comment)
		})
	}
}
