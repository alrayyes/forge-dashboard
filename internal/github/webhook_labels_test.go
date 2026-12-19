package github_test

import (
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// labelBody is a pull_request or issues delivery of action as GitHub sends it:
// the subject lists every label it carries after the change (here with the
// keys GitHub gives each), and the label that changed comes under its own key.
func labelBody(key, action, labels, updated string) string {
	return fmt.Sprintf(`{"action":%q,"number":4,%q:{"number":4,"state":"open","updated_at":%s,"labels":%s},`+
		`"label":{"id":7,"name":"bug","color":"d73a4a","default":true},"repository":{"full_name":"o/r"}}`,
		action, key, updated, labels)
}

const (
	twoLabels = `[{"id":1,"node_id":"x","url":"u","name":"enhancement","color":"a2eeef","default":false,"description":"d"},` +
		`{"id":7,"name":"bug","color":"d73a4a","default":true,"description":null}]`
	labelsWhen = `"` + when + `"`
)

func TestWebhookChange_ALabelChangeStatesTheWholeSet(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		key, action string
		kind, item  dashboard.FactKind
	}{
		"pull request labeled":   {"pull_request", "labeled", dashboard.FactPullRequestLabels, dashboard.FactPullRequestChanged},
		"pull request unlabeled": {"pull_request", "unlabeled", dashboard.FactPullRequestLabels, dashboard.FactPullRequestChanged},
		"issue labeled":          {"issue", "labeled", dashboard.FactIssueLabels, dashboard.FactIssueChanged},
		"issue unlabeled":        {"issue", "unlabeled", dashboard.FactIssueLabels, dashboard.FactIssueChanged},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := github.WebhookChange([]byte(labelBody(tc.key, tc.action, twoLabels, labelsWhen)))

			require.True(t, ok)
			require.Len(t, got.Facts, 2)
			assert.Equal(t, tc.item, got.Facts[0].Kind, "the row is still fetched")
			f := got.Facts[1]
			assert.Equal(t, tc.kind, f.Kind)
			assert.Equal(t, dashboard.ForgeGitHub, f.Forge)
			assert.Equal(t, "o/r", f.Repo)
			assert.Equal(t, 4, f.Number)
			assert.Equal(t, dashboard.LabelSet("bug", "enhancement"), f.Labels)
			assert.Equal(t, dashboard.LabelColours(
				dashboard.Label{Name: "bug", Color: "d73a4a"}, dashboard.Label{Name: "enhancement", Color: "a2eeef"},
			), f.LabelColours, "a row holds a colour for each label")
			assert.Equal(t, whenUnix, f.At)
		})
	}
}

// The last label removed leaves an empty list, which is a statement.
func TestWebhookChange_AnEmptiedSetIsStated(t *testing.T) {
	t.Parallel()

	got, ok := github.WebhookChange([]byte(labelBody("pull_request", "unlabeled", `[]`, labelsWhen)))

	require.True(t, ok)
	require.Len(t, got.Facts, 2)
	assert.Equal(t, dashboard.FactPullRequestLabels, got.Facts[1].Kind)
	assert.Empty(t, got.Facts[1].Labels)
}

func TestWebhookChange_ADeliveryThatStatesNoLabelSetAddsNoLabelFact(t *testing.T) {
	t.Parallel()

	noList := `{"action":"labeled","pull_request":{"number":4,"updated_at":"` + when + `"},"repository":{"full_name":"o/r"}}`
	for name, body := range map[string]string{
		"no list":               noList,
		"a null list":           labelBody("pull_request", "labeled", `null`, labelsWhen),
		"no time":               labelBody("pull_request", "labeled", twoLabels, `""`),
		"an unreadable time":    labelBody("pull_request", "labeled", twoLabels, `"yesterday"`),
		"an issue with no time": labelBody("issue", "labeled", twoLabels, `null`),
		"an edit":               labelBody("pull_request", "edited", twoLabels, labelsWhen),
		"an issue edit":         labelBody("issue", "edited", twoLabels, labelsWhen),
		"an assignment":         labelBody("pull_request", "assigned", twoLabels, labelsWhen),
		"an issue assignment":   labelBody("issue", "assigned", twoLabels, labelsWhen),
		"a closed issue":        labelBody("issue", "closed", twoLabels, labelsWhen),
		"a locked pull request": labelBody("pull_request", "locked", twoLabels, labelsWhen),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := github.WebhookChange([]byte(body))

			assert.True(t, ok)
			assert.Len(t, got.Facts, 1)
		})
	}
}

// A comment or a review names the pull request or issue it is on, whose labels
// the delivery says nothing of.
func TestWebhookChange_ACommentOrReviewStatesNoLabels(t *testing.T) {
	t.Parallel()

	for name, body := range map[string]string{
		"comment": `{"action":"labeled","issue":{"number":4,"updated_at":"` + when + `","labels":[]},"comment":{},"repository":{"full_name":"o/r"}}`,
		"review":  `{"action":"labeled","pull_request":{"number":4,"updated_at":"` + when + `","labels":[]},"review":{},"repository":{"full_name":"o/r"}}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := github.WebhookChange([]byte(body))

			assert.True(t, ok)
			for _, f := range got.Facts {
				assert.NotEqual(t, dashboard.FactPullRequestLabels, f.Kind)
				assert.NotEqual(t, dashboard.FactIssueLabels, f.Kind)
			}
		})
	}
}

// A pull request's labels come from its own object, not from an issue's: a
// delivery of one subject never states the other kind.
func TestWebhookChange_ALabelFactIsOfTheSubjectTheDeliveryNames(t *testing.T) {
	t.Parallel()

	body := `{"action":"labeled","pull_request":{"number":4,"updated_at":"` + when + `","labels":[{"name":"pull"}]},` +
		`"issue":{"number":9,"updated_at":"` + when + `","labels":[{"name":"issue"}]},"repository":{"full_name":"o/r"}}`

	got, ok := github.WebhookChange([]byte(body))

	require.True(t, ok)
	require.Len(t, got.Facts, 2)
	assert.Equal(t, 4, got.Facts[1].Number)
	assert.Equal(t, "pull", got.Facts[1].Labels)
}
