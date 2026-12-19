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
