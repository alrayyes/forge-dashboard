package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A thread read in full is set against the comments held from deliveries, by
// their ids and their count. Each is its own field of the commentList kind, and
// every read counts once for each.

var threadStart = time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)

// threadFixture is an aggregator that started at threadStart and now stands ten
// minutes later, with a read of pull request 7 that has just begun.
func threadFixture(t *testing.T) (*dashboard.Aggregator, *vouchingSource, dashboard.ReadStart) {
	t.Helper()

	src := newVouchingSource()
	now := threadStart
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(func() time.Time { return now }))
	agg.Refresh(t.Context())
	now = threadStart.Add(10 * time.Minute)

	return agg, src, agg.StartRead(dashboard.ForgeGitHub, detailsRepo, now)
}

func conversationFact(id string, write dashboard.CommentWrite, written time.Time) dashboard.Fact {
	return dashboard.Fact{
		Kind: dashboard.FactComment, Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Number: 7, At: written.Unix(),
		Comment: dashboard.CommentFact{ID: id, Author: "a", Body: "b", At: written.Unix(), Kind: dashboard.CommentConversation, Write: write},
	}
}

func deliverComments(agg *dashboard.Aggregator, facts ...dashboard.Fact) {
	agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Facts: facts})
}

func threadComment(id string, written time.Time) dashboard.DetailsComment {
	return dashboard.DetailsComment{ID: id, CreatedAt: written.UTC().Format(time.RFC3339)}
}

func commentListOf(agg *dashboard.Aggregator) (dashboard.FactKindCount, bool) {
	for _, c := range agg.FactReport().Comparisons {
		if c.Kind == "commentList" {
			return c, true
		}
	}

	return dashboard.FactKindCount{}, false
}

func TestCompareThread_AgreesWhenEveryCommentWasDelivered(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)
	one, two := threadStart.Add(time.Minute), threadStart.Add(2*time.Minute)
	deliverComments(agg, conversationFact("1", dashboard.WriteCreated, one), conversationFact("2", dashboard.WriteCreated, two))

	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one), threadComment("2", two)}, false)

	got, ok := commentListOf(agg)
	assert.True(t, ok)
	assert.Equal(t, 2, got.Agreed, "ids and count")
	assert.Zero(t, got.Differed)
}

func TestCompareThread_RecordsAMissedDelivery(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)
	one, two := threadStart.Add(time.Minute), threadStart.Add(2*time.Minute)
	deliverComments(agg, conversationFact("1", dashboard.WriteCreated, one))

	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one), threadComment("2", two)}, false)

	got, _ := commentListOf(agg)
	assert.Equal(t, dashboard.ForgeGitHub, got.Forge)
	assert.Equal(t, 2, got.Differed)
	assert.Equal(t, []dashboard.FieldDifference{{Field: "commentCount", Differed: 1}, {Field: "commentIds", Differed: 1}}, got.DifferedFields)
}

func TestCompareThread_ADeletedCommentLeavesTheHeldList(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)
	one, two := threadStart.Add(time.Minute), threadStart.Add(2*time.Minute)
	deliverComments(agg, conversationFact("1", dashboard.WriteCreated, one), conversationFact("2", dashboard.WriteCreated, two))
	deliverComments(agg, conversationFact("2", dashboard.WriteDeleted, two))

	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one)}, false)

	got, _ := commentListOf(agg)
	assert.Equal(t, 2, got.Agreed)
	assert.Zero(t, got.Differed)
}

func TestCompareThread_AnEditedCommentIsStillOne(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)
	one := threadStart.Add(time.Minute)
	deliverComments(agg, conversationFact("1", dashboard.WriteCreated, one), conversationFact("1", dashboard.WriteEdited, one))

	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one)}, false)

	got, _ := commentListOf(agg)
	assert.Equal(t, 2, got.Agreed)
}

func TestCompareThread_LeavesOutWhatNoDeliveryCouldHaveCovered(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)
	before := threadStart.Add(-time.Hour)
	justNow := start.Began.Add(-time.Second)
	deliverComments(agg, conversationFact("2", dashboard.WriteCreated, threadStart.Add(time.Minute)))

	// Comment 1 was written before the server started and 3 just before the read
	// began, so a delivery may still be on its way.
	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start,
		[]dashboard.DetailsComment{threadComment("1", before), threadComment("2", threadStart.Add(time.Minute)), threadComment("3", justNow)}, false)

	got, _ := commentListOf(agg)
	assert.Equal(t, 2, got.Agreed)
	assert.Zero(t, got.Differed)
}

func TestCompareThread_SaysNothingWhenNothingCanBeSet(t *testing.T) {
	t.Parallel()
	one := threadStart.Add(time.Minute)
	tests := map[string]func(*dashboard.Aggregator, *vouchingSource, *dashboard.ReadStart, *bool){
		"a list the forge cut short": func(_ *dashboard.Aggregator, _ *vouchingSource, _ *dashboard.ReadStart, truncated *bool) {
			*truncated = true
		},
		"webhooks not working when the read began": func(_ *dashboard.Aggregator, _ *vouchingSource, start *dashboard.ReadStart, _ *bool) {
			start.Hooked = false
		},
		"a gap in the deliveries since the server started": func(_ *dashboard.Aggregator, src *vouchingSource, _ *dashboard.ReadStart, _ *bool) {
			src.gap = threadStart.Add(5 * time.Minute)
		},
		"a webhook that no longer sends comments": func(_ *dashboard.Aggregator, src *vouchingSource, _ *dashboard.ReadStart, _ *bool) {
			src.events = []string{"push"}
		},
	}
	for name, change := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg, src, start := threadFixture(t)
			deliverComments(agg, conversationFact("1", dashboard.WriteCreated, one))
			truncated := false
			change(agg, src, &start, &truncated)

			agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one), threadComment("2", one)}, truncated)

			_, ok := commentListOf(agg)
			assert.False(t, ok)
		})
	}
}

func TestCompareThread_AThreadWithNoCommentsOnEitherSideIsNoEvidence(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)

	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, nil, false)

	_, ok := commentListOf(agg)
	assert.False(t, ok)
}

func TestCompareThread_OnlyConversationCommentsAreHeld(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)
	one := threadStart.Add(time.Minute)
	onCode := conversationFact("5", dashboard.WriteCreated, one)
	onCode.Comment.Kind = dashboard.CommentOnCode
	review := conversationFact("6", dashboard.WriteCreated, one)
	review.Comment.Kind = dashboard.CommentReview
	deliverComments(agg, onCode, review, conversationFact("1", dashboard.WriteCreated, one))

	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one)}, false)

	got, _ := commentListOf(agg)
	assert.Equal(t, 2, got.Agreed)
	assert.Zero(t, got.Differed)
}

func TestCompareThread_ARedeliveredCreateAfterADeleteStaysDeleted(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)
	one, two := threadStart.Add(time.Minute), threadStart.Add(2*time.Minute)
	deliverComments(agg, conversationFact("1", dashboard.WriteCreated, one), conversationFact("2", dashboard.WriteCreated, two))
	deliverComments(agg, conversationFact("2", dashboard.WriteDeleted, two))
	deliverComments(agg, conversationFact("2", dashboard.WriteCreated, two))

	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one)}, false)

	got, _ := commentListOf(agg)
	assert.Equal(t, 2, got.Agreed)
	assert.Zero(t, got.Differed)
}

func TestCompareThread_ADeleteBeforeItsCreateStaysDeleted(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)
	one, two := threadStart.Add(time.Minute), threadStart.Add(2*time.Minute)
	deliverComments(agg, conversationFact("2", dashboard.WriteDeleted, two))
	deliverComments(agg, conversationFact("1", dashboard.WriteCreated, one), conversationFact("2", dashboard.WriteCreated, two))

	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one)}, false)

	got, _ := commentListOf(agg)
	assert.Equal(t, 2, got.Agreed)
	assert.Zero(t, got.Differed)
}

func TestCompareThread_ADuplicateCreateCountsOnce(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)
	one := threadStart.Add(time.Minute)
	deliverComments(agg, conversationFact("1", dashboard.WriteCreated, one), conversationFact("1", dashboard.WriteCreated, one))

	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one)}, false)

	got, _ := commentListOf(agg)
	assert.Equal(t, 2, got.Agreed)
	assert.Zero(t, got.Differed)
}

// A thread held from deliveries is served in place of a forge read once the
// record has shown, often enough, that it matches a full read, and only for an
// item opened after the server started: nothing before then was delivered to it.

// provenThread is threadFixture with pull request 7 opened a minute after the
// server started, and enough full reads agreeing with the deliveries to trust
// them. Comments 1 and 2 are held.
func provenThread(t *testing.T) (*dashboard.Aggregator, *vouchingSource) {
	t.Helper()
	agg, src, start := threadFixture(t)
	agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: detailsRepo,
		Item: &dashboard.ItemDelivery{Row: dashboard.ItemPullRequest, Number: 7, Body: "text", Created: threadStart.Add(time.Minute).Unix()},
	})
	one, two := threadStart.Add(2*time.Minute), threadStart.Add(3*time.Minute)
	deliverComments(agg, conversationFact("1", dashboard.WriteCreated, one), conversationFact("2", dashboard.WriteCreated, two))
	for range 10 {
		agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one), threadComment("2", two)}, false)
	}

	return agg, src
}

func heldComments(agg *dashboard.Aggregator) ([]dashboard.DetailsComment, bool) {
	return agg.HeldComments(dashboard.ForgeGitHub, detailsRepo, dashboard.ItemPullRequest, 7)
}

func TestHeldComments_ServesTheCommentsOnceTheRecordProvesThem(t *testing.T) {
	t.Parallel()
	agg, _ := provenThread(t)

	got, ok := heldComments(agg)

	assert.True(t, ok)
	if assert.Len(t, got, 2) {
		assert.Equal(t, "1", got[0].ID)
		assert.Equal(t, "a", got[0].Author.Login)
		assert.Equal(t, "b", got[0].Text)
		assert.Equal(t, dashboard.FormatMarkdown, got[0].Format)
		assert.Equal(t, threadStart.Add(2*time.Minute).Format(time.RFC3339), got[0].CreatedAt)
		assert.False(t, got[0].Edited)
		assert.Equal(t, "2", got[1].ID)
	}
}

func TestHeldComments_NothingIsServedBeforeTheRecordProvesThem(t *testing.T) {
	t.Parallel()
	agg, _, start := threadFixture(t)
	agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: detailsRepo,
		Item: &dashboard.ItemDelivery{Row: dashboard.ItemPullRequest, Number: 7, Created: threadStart.Add(time.Minute).Unix()},
	})
	one := threadStart.Add(2 * time.Minute)
	deliverComments(agg, conversationFact("1", dashboard.WriteCreated, one))
	for range 9 {
		agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, start, []dashboard.DetailsComment{threadComment("1", one)}, false)
	}

	_, ok := heldComments(agg)

	assert.False(t, ok, "eighteen agreements are not twenty")
}

func TestHeldComments_OneDifferenceWithdrawsTheProof(t *testing.T) {
	t.Parallel()
	agg, _ := provenThread(t)
	one, two := threadStart.Add(2*time.Minute), threadStart.Add(3*time.Minute)
	missed := []dashboard.DetailsComment{threadComment("1", one), threadComment("2", two), threadComment("3", threadStart.Add(4*time.Minute))}
	agg.CompareThread(dashboard.ForgeGitHub, detailsRepo, 7, agg.StartRead(dashboard.ForgeGitHub, detailsRepo, threadStart.Add(10*time.Minute)), missed, false)

	_, ok := heldComments(agg)

	assert.False(t, ok)
}

func TestHeldComments_AnEditChangesTheTextAndMarksIt(t *testing.T) {
	t.Parallel()
	agg, _ := provenThread(t)
	edit := conversationFact("1", dashboard.WriteEdited, threadStart.Add(2*time.Minute))
	edit.Comment.Body = "better"
	deliverComments(agg, edit)

	got, ok := heldComments(agg)

	assert.True(t, ok)
	assert.Equal(t, "better", got[0].Text)
	assert.True(t, got[0].Edited)
}

func TestHeldComments_AnEditOfACommentNeverHeldKeepsTheAnswerPartial(t *testing.T) {
	t.Parallel()
	agg, _ := provenThread(t)
	deliverComments(agg, conversationFact("9", dashboard.WriteEdited, threadStart.Add(4*time.Minute)))

	_, ok := heldComments(agg)

	assert.False(t, ok, "its text and place in the list are unknown")
}

func TestHeldComments_ADeletedCommentIsLeftOut(t *testing.T) {
	t.Parallel()
	agg, _ := provenThread(t)
	deliverComments(agg, conversationFact("1", dashboard.WriteDeleted, threadStart.Add(2*time.Minute)))

	got, ok := heldComments(agg)

	assert.True(t, ok)
	if assert.Len(t, got, 1) {
		assert.Equal(t, "2", got[0].ID)
	}
}

func TestHeldComments_AnItemOpenedBeforeTheServerStartedIsNotServed(t *testing.T) {
	t.Parallel()
	for name, created := range map[string]int64{"before": threadStart.Add(-time.Hour).Unix(), "unknown": 0} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg, _ := provenThread(t)
			agg.Delivered(dashboard.RepoChange{
				Forge: dashboard.ForgeGitHub, Repo: detailsRepo,
				Item: &dashboard.ItemDelivery{Row: dashboard.ItemPullRequest, Number: 7, Body: "text", Created: created},
			})

			_, ok := heldComments(agg)

			assert.False(t, ok)
		})
	}
}

func TestHeldComments_NothingIsServedWhenTheDeliveriesCannotBeTrusted(t *testing.T) {
	t.Parallel()
	tests := map[string]func(*vouchingSource){
		"a gap in the deliveries":                    func(src *vouchingSource) { src.gap = threadStart.Add(5 * time.Minute) },
		"a webhook that no longer sends comments":    func(src *vouchingSource) { src.events = []string{"push"} },
		"a repository whose webhook stopped working": func(src *vouchingSource) { src.hasWebhook = false },
	}
	for name, change := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg, src := provenThread(t)
			change(src)
			agg.Refresh(t.Context())

			_, ok := heldComments(agg)

			assert.False(t, ok)
		})
	}
}

func TestHeldComments_AnItemNoDeliveryNamedIsNotServed(t *testing.T) {
	t.Parallel()
	agg, _ := provenThread(t)

	_, ok := agg.HeldComments(dashboard.ForgeGitHub, detailsRepo, dashboard.ItemPullRequest, 8)

	assert.False(t, ok)
}
