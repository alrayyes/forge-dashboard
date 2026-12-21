package forgejo

import (
	"net/http"
	"slices"
	"strings"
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

// declared is every "event.action" with its handling and the rows it reaches,
// the rows sorted so the order they are written in doesn't matter.
func declared() map[string]string {
	got := map[string]string{}
	for _, h := range webhookHandlings {
		kinds := make([]string, 0, len(h.Reaches))
		for _, kind := range h.Reaches {
			kinds = append(kinds, string(kind))
		}
		slices.Sort(kinds)
		for _, action := range actionsOf(h) {
			got[h.Event+"."+action] = strings.TrimSpace(string(h.Handling) + " " + strings.Join(kinds, ","))
		}
	}

	return got
}

// Every event type and action Forgejo is declared for, spelled out, so losing
// one, adding one or changing what one does fails here. The rows are the
// design's table (openspec/changes/event-driven-snapshot/design.md). A release
// reaches none: a row takes it from the releases list, not from a fetch.
func TestDeclaredHandlingsAreExactlyThese(t *testing.T) {
	t.Parallel()

	const (
		push        = "translated push"
		pullTitled  = "translated pullRequestChanged,pullRequestTitle"
		issueTitled = "translated issueChanged,issueTitle"
		changed     = "translated pullRequestChanged"
		closed      = "translated pullRequestClosed,pullRequestMerged"
		reopened    = "translated pullRequestReopened"
		review      = "translated review"
		issue       = "translated issueChanged"
		labelled    = "translated pullRequestChanged,pullRequestLabels"
		issueTag    = "translated issueChanged,issueLabels"
		issueEnd    = "translated issueClosed"
		issueNew    = "translated issueReopened"
		comment     = "translated comment"
		check       = "refetched check"
		ignored     = "ignored"
	)
	want := map[string]string{
		"fork.":                                              "translated repository",
		"push.":                                              push,
		"delete.":                                            push,
		"pull_request.edited":                                pullTitled,
		"pull_request.opened":                                changed,
		"pull_request_assign.assigned":                       changed,
		"pull_request_assign.unassigned":                     changed,
		"pull_request_label.label_cleared":                   labelled,
		"pull_request_label.label_updated":                   labelled,
		"pull_request_milestone.demilestoned":                changed,
		"pull_request_milestone.milestoned":                  changed,
		"pull_request_review_request.review_request_removed": changed,
		"pull_request_review_request.review_requested":       changed,
		"pull_request_sync.synchronized":                     changed,
		"pull_request.closed":                                closed,
		"pull_request.reopened":                              reopened,
		"pull_request_review_approved.reviewed":              review,
		"pull_request_review_rejected.reviewed":              review,
		"pull_request_review_comment.reviewed":               review,
		"issues.closed":                                      issueEnd,
		"issues.edited":                                      issueTitled,
		"issues.opened":                                      issue,
		"issues.reopened":                                    issueNew,
		"issue_assign.assigned":                              issue,
		"issue_assign.unassigned":                            issue,
		"issue_label.label_cleared":                          issueTag,
		"issue_label.label_updated":                          issueTag,
		"issue_milestone.demilestoned":                       issue,
		"issue_milestone.milestoned":                         issue,
		"issue_comment.created":                              comment,
		"issue_comment.deleted":                              comment,
		"issue_comment.edited":                               comment,
		"pull_request_comment.created":                       comment,
		"pull_request_comment.deleted":                       comment,
		"pull_request_comment.edited":                        comment,
		"action_run_failure.failure":                         check,
		"action_run_success.success":                         check,
		"release.deleted":                                    ignored,
		"release.published":                                  ignored,
		"release.updated":                                    ignored,
		"package.created":                                    "translated package",
		"package.deleted":                                    "translated package",
	}

	assert.Equal(t, want, declared())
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
				if h.Handling == dashboard.HandlingTranslated {
					subject = translatedSubject(h)
				}
				d := read("", h.Event, `{"action":"`+action+`",`+subject+`,`+repoKey+`}`)

				assert.Nil(t, d.Unknown)
				if h.Handling == dashboard.HandlingIgnored {
					require.NotNil(t, d.Change)
					assert.Empty(t, d.Change.Facts)

					return
				}
				if h.Handling == dashboard.HandlingTranslated {
					require.NotNil(t, d.Change)
					assertTranslated(t, h, *d.Change)

					return
				}
				assert.Nil(t, d.Change)
			})
		}
	}
}

// A translated delivery states one fact of a kind it declares, but a fork
// states a count, which is no fact about a row's subject.
func assertTranslated(t *testing.T, h dashboard.EventHandling, c dashboard.RepoChange) {
	t.Helper()

	if h.Event == "fork" {
		assert.NotNil(t, c.Counts)

		return
	}
	require.Len(t, c.Facts, 1)
	assert.Contains(t, h.Reaches, c.Facts[0].Kind)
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

// translatedSubject is the keys a push, pull request, issue, review or
// comment delivery names its subject by.
func translatedSubject(h dashboard.EventHandling) string {
	has := func(kind dashboard.FactKind) bool { return slices.Contains(h.Reaches, kind) }
	switch {
	case h.Event == "package":
		return `"package":{"type":"npm","name":"p","version":"1"}`
	case h.Event == "fork":
		return `"forkee":{"name":"r","full_name":"o/r","owner":{"login":"o"},"forks_count":1}`
	case has(dashboard.FactPush):
		return `"ref":"refs/heads/main","before":"a","after":"b"`
	case has(dashboard.FactReview):
		return `"review":{},"pull_request":{"number":1}`
	case has(dashboard.FactComment):
		return `"comment":{},"issue":{"number":1}`
	case slices.ContainsFunc(h.Reaches, func(k dashboard.FactKind) bool { return strings.HasPrefix(string(k), "issue") }):
		return `"issue":{"number":1}`
	}

	return `"pull_request":{"number":1,"merged":false}`
}

// A package delivery has no repository key: it names the repository inside the
// package, and a delivery is routed by that.
func TestReadDelivery_APackageNamesItsRepositoryInsideThePackage(t *testing.T) {
	t.Parallel()

	d := read("package", "package", `{"action":"created","package":{"type":"npm","name":"portal","version":"1","repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"},"html_url":"https://forge.example/o/r"}}}`)

	assert.Equal(t, []string{"o", "r", "o/r"}, []string{d.Owner, d.Name, d.FullName})
	assert.Equal(t, "https://forge.example", d.Instance)
	assert.Nil(t, d.Unknown)
	assert.NotNil(t, d.Change)
}

// A body with a repository key of its own is never narrowed to the one inside
// its package.
func TestReadDelivery_APackageBodyWithARepositoryKeyKeepsIt(t *testing.T) {
	t.Parallel()

	d := read("package", "package", `{"action":"created",`+repoKey+`,"package":{"type":"npm","name":"p","version":"1","repository":{"name":"x","full_name":"o/x","owner":{"login":"o"}}}}`)

	assert.Equal(t, "o/r", d.FullName)
}

// Forgejo's PackagePayload writes the repository key with no omitempty and
// notifyPackage never sets it, so a real delivery carries "repository": null
// (and "organization": null), with the repository inside the package.
func TestReadDelivery_APackageWithANullRepositoryKeyIsRoutedByItsPackage(t *testing.T) {
	t.Parallel()

	d := read("package", "package", `{"action":"created","repository":null,"organization":null,"sender":{"login":"u"},`+
		`"package":{"type":"npm","name":"portal","version":"1","repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"},"html_url":"https://forge.example/o/r"}}}`)

	assert.Equal(t, []string{"o", "r", "o/r"}, []string{d.Owner, d.Name, d.FullName})
	assert.Equal(t, "https://forge.example", d.Instance)
	require.NotNil(t, d.Change)
	assert.NotNil(t, d.Change.Package)
}

func TestReadDelivery_ANullRepositoryKeyWithNoPackageNamesNothing(t *testing.T) {
	t.Parallel()

	d := read("push", "push", `{"repository":null}`)

	assert.Empty(t, d.FullName)
}
