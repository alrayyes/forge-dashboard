package forgejo_test

import (
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// labelBody is a pull_request_label or issue_label delivery as Forgejo sends
// it: the whole subject, whose labels are every label it carries after the
// change (modules/structs, services/webhook/notifier.go).
func labelBody(key, action, labels, updated string) string {
	return fmt.Sprintf(`{"action":%q,%q:{"number":4,"state":"open","updated_at":%s,"labels":%s},`+
		`"repository":{"full_name":"o/r","default_branch":"main"}}`, action, key, updated, labels)
}

const (
	twoLabels = `[{"id":1,"name":"kind/bug","exclusive":false,"is_archived":false,"color":"ee0701","description":"","url":"u"},` +
		`{"id":2,"name":"topic/web","color":"00aabb"}]`
	labelsWhen = `"` + when + `"`
)

func TestWebhookChange_ALabelChangeStatesTheWholeSet(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		key, action string
		kind, item  dashboard.FactKind
	}{
		"pull request updated": {"pull_request", "label_updated", dashboard.FactPullRequestLabels, dashboard.FactPullRequestChanged},
		"issue updated":        {"issue", "label_updated", dashboard.FactIssueLabels, dashboard.FactIssueChanged},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := forgejo.WebhookChange([]byte(labelBody(tc.key, tc.action, twoLabels, labelsWhen)))

			require.True(t, ok)
			require.Len(t, got.Facts, 2)
			assert.Equal(t, tc.item, got.Facts[0].Kind, "the row is still fetched")
			f := got.Facts[1]
			assert.Equal(t, tc.kind, f.Kind)
			assert.Equal(t, dashboard.ForgeForgejo, f.Forge)
			assert.Equal(t, "o/r", f.Repo)
			assert.Equal(t, 4, f.Number)
			assert.Equal(t, dashboard.LabelSet("kind/bug", "topic/web"), f.Labels)
			assert.Equal(t, whenUnix, f.At)
		})
	}
}

// Forgejo builds the label_cleared payload from the subject as loaded before the
// clear, and its clear never resets the labels on that object, so the body can
// still list what was removed. The action itself says the set is empty.
func TestWebhookChange_AClearedSetIsStatedEmptyWhateverTheBodyLists(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		key, labels string
		kind, item  dashboard.FactKind
	}{
		"pull request, stale labels": {"pull_request", twoLabels, dashboard.FactPullRequestLabels, dashboard.FactPullRequestChanged},
		"pull request, empty":        {"pull_request", `[]`, dashboard.FactPullRequestLabels, dashboard.FactPullRequestChanged},
		"issue, stale labels":        {"issue", twoLabels, dashboard.FactIssueLabels, dashboard.FactIssueChanged},
		"issue, empty":               {"issue", `[]`, dashboard.FactIssueLabels, dashboard.FactIssueChanged},
		"issue, null":                {"issue", `null`, dashboard.FactIssueLabels, dashboard.FactIssueChanged},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := forgejo.WebhookChange([]byte(labelBody(tc.key, "label_cleared", tc.labels, labelsWhen)))

			require.True(t, ok)
			require.Len(t, got.Facts, 2)
			assert.Equal(t, tc.item, got.Facts[0].Kind, "the row is still fetched")
			f := got.Facts[1]
			assert.Equal(t, tc.kind, f.Kind)
			assert.Equal(t, 4, f.Number)
			assert.Empty(t, f.Labels)
			assert.Equal(t, whenUnix, f.At)
		})
	}
}

func TestWebhookChange_ADeliveryThatStatesNoLabelSetAddsNoLabelFact(t *testing.T) {
	t.Parallel()

	for name, body := range map[string]string{
		"a null list":            labelBody("pull_request", "label_updated", `null`, labelsWhen),
		"no time":                labelBody("pull_request", "label_updated", twoLabels, `null`),
		"an unreadable time":     labelBody("issue", "label_updated", twoLabels, `"yesterday"`),
		"a pull request edit":    labelBody("pull_request", "edited", twoLabels, labelsWhen),
		"an issue edit":          labelBody("issue", "edited", twoLabels, labelsWhen),
		"a pull request assign":  labelBody("pull_request", "assigned", twoLabels, labelsWhen),
		"an issue assign":        labelBody("issue", "assigned", twoLabels, labelsWhen),
		"an issue milestone":     labelBody("issue", "milestoned", twoLabels, labelsWhen),
		"a pull request opening": labelBody("pull_request", "opened", twoLabels, labelsWhen),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := forgejo.WebhookChange([]byte(body))

			assert.True(t, ok)
			assert.Len(t, got.Facts, 1)
		})
	}
}

// A comment or a review names the subject it is on, whose labels the delivery
// says nothing of.
func TestWebhookChange_ACommentOrReviewStatesNoLabels(t *testing.T) {
	t.Parallel()

	for name, body := range map[string]string{
		"comment": `{"action":"label_updated","issue":{"number":4,"updated_at":"` + when + `","labels":[]},"comment":{},` +
			`"repository":{"full_name":"o/r"}}`,
		"review": `{"action":"label_updated","pull_request":{"number":4,"updated_at":"` + when + `","labels":[]},"review":{},` +
			`"repository":{"full_name":"o/r"}}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := forgejo.WebhookChange([]byte(body))

			assert.True(t, ok)
			for _, f := range got.Facts {
				assert.NotEqual(t, dashboard.FactPullRequestLabels, f.Kind)
				assert.NotEqual(t, dashboard.FactIssueLabels, f.Kind)
			}
		})
	}
}
