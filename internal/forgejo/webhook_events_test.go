package forgejo

import (
	"maps"
	"net/http"
	"slices"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Subscribing "issues" or "pull_request" also gets these types
// (routers/api/v1/utils/hook.go, issuesHook and pullHook).
var coveredEvents = []string{
	"issue_assign", "issue_label", "issue_milestone", "issue_comment",
	"pull_request_assign", "pull_request_label", "pull_request_milestone", "pull_request_comment",
	"pull_request_review_request", "pull_request_sync",
}

func TestEveryEventHasADeclaredHandling(t *testing.T) {
	t.Parallel()

	for _, event := range slices.Concat(forgejoWebhookEvents, coveredEvents) {
		assert.True(t, slices.ContainsFunc(webhookHandlings, func(h dashboard.EventHandling) bool { return h.Event == event }),
			"%s has no declared handling", event)
	}
}

func TestDeclaredHandlingsAreComplete(t *testing.T) {
	t.Parallel()

	seen := map[string]bool{}
	for _, h := range webhookHandlings {
		switch h.Handling {
		case dashboard.HandlingIgnored:
			assert.NotEmpty(t, h.Reason, "%s %v is ignored without a reason", h.Event, h.Actions)
			assert.Empty(t, h.Reaches, "%s %v is ignored and reaches rows", h.Event, h.Actions)
		case dashboard.HandlingTranslated, dashboard.HandlingRefetched:
			assert.NotEmpty(t, h.Reaches, "%s %v names no rows", h.Event, h.Actions)
		default:
			t.Errorf("%s %v has handling %q", h.Event, h.Actions, h.Handling)
		}
		for _, action := range actionsOf(h) {
			assert.False(t, seen[h.Event+"."+action], "%s %s is declared twice", h.Event, action)
			seen[h.Event+"."+action] = true
		}
	}
}

func actionsOf(h dashboard.EventHandling) []string {
	if len(h.Actions) == 0 {
		return []string{""}
	}

	return h.Actions
}

// The rows each event reaches, as the design's table names them
// (openspec/changes/event-driven-snapshot/design.md). A Forgejo release shows
// on no row, so it is ignored and reaches none.
func TestDeclaredRowsMatchTheDesign(t *testing.T) {
	t.Parallel()

	changed := []dashboard.FactKind{dashboard.FactPullRequestChanged}
	review := []dashboard.FactKind{dashboard.FactReview}
	issue := []dashboard.FactKind{dashboard.FactIssueChanged}
	comment := []dashboard.FactKind{dashboard.FactComment}
	check := []dashboard.FactKind{dashboard.FactCheck}
	want := map[string][]dashboard.FactKind{
		"push": {dashboard.FactPush},
		"pull_request": {
			dashboard.FactPullRequestChanged, dashboard.FactPullRequestClosed,
			dashboard.FactPullRequestMerged, dashboard.FactPullRequestReopened,
		},
		"pull_request_assign": changed, "pull_request_label": changed, "pull_request_milestone": changed,
		"pull_request_review_request": changed, "pull_request_sync": changed,
		"pull_request_review_approved": review, "pull_request_review_rejected": review, "pull_request_review_comment": review,
		"issues": issue, "issue_assign": issue, "issue_label": issue, "issue_milestone": issue,
		"issue_comment": comment, "pull_request_comment": comment,
		"action_run_failure": check, "action_run_success": check,
		"release": nil,
	}

	got := map[string]map[dashboard.FactKind]bool{}
	for _, h := range webhookHandlings {
		if got[h.Event] == nil {
			got[h.Event] = map[dashboard.FactKind]bool{}
		}
		for _, kind := range h.Reaches {
			got[h.Event][kind] = true
		}
	}

	require.ElementsMatch(t, slices.Collect(maps.Keys(want)), slices.Collect(maps.Keys(got)))
	for event, kinds := range want {
		assert.ElementsMatch(t, kinds, slices.Collect(maps.Keys(got[event])), event)
	}
}

func read(event, eventType, body string) dashboard.Delivery {
	h := http.Header{}
	h.Set("X-Forgejo-Event", event)
	h.Set("X-Forgejo-Event-Type", eventType)

	return ReadDelivery(h, []byte(body))
}

const repoKey = `"repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"}}`

// What each declaration says is what reading a delivery of it does.
func TestDeclaredHandlingIsWhatADeliveryDoes(t *testing.T) {
	t.Parallel()

	for _, h := range webhookHandlings {
		for _, action := range actionsOf(h) {
			t.Run(h.Event+" "+action, func(t *testing.T) {
				t.Parallel()

				subject := `"` + h.Event + `":{}`
				d := read("", h.Event, `{"action":"`+action+`",`+subject+`,`+repoKey+`}`)

				assert.Nil(t, d.Unknown)
				if h.Handling == dashboard.HandlingIgnored {
					require.NotNil(t, d.Change)
					assert.Empty(t, d.Change.Facts)

					return
				}
				assert.Equal(t, dashboard.HandlingRefetched, h.Handling)
				assert.Nil(t, d.Change)
			})
		}
	}
}

// The event type names the event exactly; the coarser event header is the same
// for a review comment as for others.
func TestDeliveryIsDeclaredByItsEventType(t *testing.T) {
	t.Parallel()

	d := read("pull_request_approved", "pull_request_review_approved", `{"action":"reviewed",`+repoKey+`}`)
	assert.Nil(t, d.Unknown)

	h := http.Header{}
	h.Set("X-Gitea-Event", "push")
	assert.Nil(t, ReadDelivery(h, []byte(`{}`)).Unknown, "with no event type, the event names it")
}

func TestUndeclaredDeliveryFetchesAsBefore(t *testing.T) {
	t.Parallel()

	t.Run("an unknown event", func(t *testing.T) {
		d := read("wiki", "wiki", `{"action":"created",`+repoKey+`}`)

		assert.Equal(t, &dashboard.UnknownEvent{Event: "wiki", Action: "created"}, d.Unknown)
		assert.Nil(t, d.Change)
	})
	t.Run("an unknown action of an ignored event", func(t *testing.T) {
		d := read("release", "release", `{"action":"yanked","release":{},`+repoKey+`}`)

		require.NotNil(t, d.Unknown)
		assert.Nil(t, d.Change)
	})
}
