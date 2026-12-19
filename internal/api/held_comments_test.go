package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A thread held from deliveries answers a kept-only read with its comments, and
// no forge read, once the record has shown such lists match a full read in ids,
// count, author and text (#7908).

// deliverComment sends a comment written at, one minute from now: after the
// server started, and before a read that began an hour from now.
func (f *heldItemFixture) deliverComment(number int, id string, write dashboard.CommentWrite, body string) {
	f.t.Helper()
	at := time.Now().Add(time.Minute).Unix()
	f.svc.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: heldItemRepo,
		Facts: []dashboard.Fact{{
			Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: heldItemRepo, Number: number, At: at,
			Comment: dashboard.CommentFact{ID: id, Author: "ada", Body: body, At: at, Kind: dashboard.CommentConversation, Write: write},
		}},
	})
}

// prove has full reads of the thread agree with the comments held, until the
// record trusts them.
func (f *heldItemFixture) prove(number int, id, body string) {
	f.t.Helper()
	read := []dashboard.DetailsComment{{
		ID: id, CreatedAt: time.Now().Add(time.Minute).UTC().Format(time.RFC3339),
		Author: &dashboard.Person{Login: "ada"}, Text: body,
	}}
	start := f.svc.StartRead(dashboard.ForgeGitHub, heldItemRepo, time.Now().Add(time.Hour))
	for range 10 {
		f.svc.CompareThread(dashboard.ForgeGitHub, heldItemRepo, number, start, read, false)
	}
}

func (f *heldItemFixture) opened(row dashboard.ItemKindRow, number int) {
	f.deliver(row, dashboard.ItemDelivery{Number: number, Body: "text", State: dashboard.IssueStateOpen, Created: time.Now().Add(30 * time.Second).Unix()})
}

func TestPullRequestDetails_CachedServesTheHeldCommentsOnceProven(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.opened(dashboard.ItemPullRequest, 7)
	f.deliverComment(7, "11", dashboard.WriteCreated, "Looks right.")
	f.prove(7, "11", "Looks right.")

	status, body := f.get(heldPRPath, 7, true)

	require.Equal(t, http.StatusOK, status)
	assert.NotContains(t, body, "partial")
	assert.NotContains(t, body, "current", "reactions and review comments were not read")
	assert.InDelta(t, 1, body["commentCount"], 0)
	comments, _ := body["comments"].([]any)
	require.Len(t, comments, 1)
	first, _ := comments[0].(map[string]any)
	assert.Equal(t, "11", first["id"])
	assert.Equal(t, "Looks right.", first["text"])
	author, _ := first["author"].(map[string]any)
	assert.Equal(t, "ada", author["login"])
	assert.Zero(t, f.source.reads.Load(), "the forge was not read")
}

func TestPullRequestDetails_CachedStaysPartialBeforeTheRecordProvesTheComments(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.opened(dashboard.ItemPullRequest, 7)
	f.deliverComment(7, "11", dashboard.WriteCreated, "Looks right.")

	_, body := f.get(heldPRPath, 7, true)

	assert.Equal(t, true, body["partial"])
	assert.Equal(t, []any{}, body["comments"], "no comment is claimed")
}

func TestPullRequestDetails_CachedStaysPartialForAnEditNeverSeen(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.opened(dashboard.ItemPullRequest, 7)
	f.deliverComment(7, "11", dashboard.WriteCreated, "Looks right.")
	f.prove(7, "11", "Looks right.")
	f.deliverComment(7, "99", dashboard.WriteEdited, "from before")

	_, body := f.get(heldPRPath, 7, true)

	assert.Equal(t, true, body["partial"])
	assert.Equal(t, []any{}, body["comments"])
}

func TestIssueDetails_CachedServesTheHeldCommentsOnceProven(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.opened(dashboard.ItemIssueRow, 3)
	f.deliverComment(3, "21", dashboard.WriteCreated, "Same here.")
	f.prove(3, "21", "Same here.")

	status, body := f.get(heldIssuePath, 3, true)

	require.Equal(t, http.StatusOK, status)
	assert.NotContains(t, body, "partial")
	assert.InDelta(t, 1, body["commentCount"], 0)
	comments, _ := body["comments"].([]any)
	require.Len(t, comments, 1)
	assert.Zero(t, f.source.reads.Load(), "the forge was not read")
}

func TestIssueDetails_CachedStaysPartialBeforeTheRecordProvesTheComments(t *testing.T) {
	t.Parallel()
	f := newHeldItemFixture(t)
	f.opened(dashboard.ItemIssueRow, 3)
	f.deliverComment(3, "21", dashboard.WriteCreated, "Same here.")

	_, body := f.get(heldIssuePath, 3, true)

	assert.Equal(t, true, body["partial"])
	assert.Equal(t, []any{}, body["comments"])
}
