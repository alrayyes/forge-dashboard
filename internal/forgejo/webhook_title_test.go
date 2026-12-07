package forgejo_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const titleWhen = "2026-12-01T10:00:00Z"

var titleWhenUnix = time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC).Unix()

func titleBody(key, action, changes, title string) string {
	return fmt.Sprintf(`{"action":%q,%s"%s":{"number":4,"title":%q,"updated_at":%q},"repository":{"full_name":"o/r"}}`,
		action, changes, key, title, titleWhen)
}

const titleEdit = `"changes":{"title":{"from":"old"}},`

func TestWebhookChange_AnEditedTitleStatesTheNewOne(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		key  string
		kind dashboard.FactKind
		item dashboard.FactKind
	}{
		"pull request": {"pull_request", dashboard.FactPullRequestTitle, dashboard.FactPullRequestChanged},
		"issue":        {"issue", dashboard.FactIssueTitle, dashboard.FactIssueChanged},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := forgejo.WebhookChange([]byte(titleBody(tc.key, "edited", titleEdit, "new")))

			require.True(t, ok)
			require.Len(t, got.Facts, 2)
			assert.Equal(t, tc.item, got.Facts[0].Kind, "the row is still fetched")
			f := got.Facts[1]
			assert.Equal(t, tc.kind, f.Kind)
			assert.Equal(t, dashboard.ForgeForgejo, f.Forge)
			assert.Equal(t, "o/r", f.Repo)
			assert.Equal(t, 4, f.Number)
			assert.Equal(t, "new", f.Title)
			assert.Equal(t, titleWhenUnix, f.At)
		})
	}
}

func TestWebhookChange_AnEditThatStatesNoTitleAddsNoTitleFact(t *testing.T) {
	t.Parallel()

	for name, body := range map[string]string{
		"body edited":       titleBody("pull_request", "edited", `"changes":{"body":{"from":"x"}},`, "new"),
		"no changes":        titleBody("pull_request", "edited", "", "new"),
		"empty title":       titleBody("pull_request", "edited", titleEdit, ""),
		"not an edit":       titleBody("pull_request", "label_updated", titleEdit, "new"),
		"issue not an edit": titleBody("issue", "label_updated", titleEdit, "new"),
		"issue body edited": titleBody("issue", "edited", `"changes":{"body":{"from":"x"}},`, "new"),
		"zero time":         fmt.Sprintf(`{"action":"edited",%s"pull_request":{"number":4,"title":"new","updated_at":"0001-01-01T00:00:00Z"},"repository":{"full_name":"o/r"}}`, titleEdit),
		"no time":           fmt.Sprintf(`{"action":"edited",%s"pull_request":{"number":4,"title":"new"},"repository":{"full_name":"o/r"}}`, titleEdit),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := forgejo.WebhookChange([]byte(body))

			assert.True(t, ok)
			assert.Len(t, got.Facts, 1)
		})
	}
}

// A comment or a review names the pull request or issue it is on, whose title
// the delivery says nothing of.
func TestWebhookChange_ACommentOrReviewStatesNoTitle(t *testing.T) {
	t.Parallel()

	for name, body := range map[string]string{
		"comment": `{"action":"edited",` + titleEdit + `"issue":{"number":4,"title":"new","updated_at":"` + titleWhen + `"},"comment":{},"repository":{"full_name":"o/r"}}`,
		"review":  `{"action":"edited",` + titleEdit + `"pull_request":{"number":4,"title":"new","updated_at":"` + titleWhen + `"},"review":{},"repository":{"full_name":"o/r"}}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := forgejo.WebhookChange([]byte(body))

			assert.True(t, ok)
			assert.Len(t, got.Facts, 1)
		})
	}
}
