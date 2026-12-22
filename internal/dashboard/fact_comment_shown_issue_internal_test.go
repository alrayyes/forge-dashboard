package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A proven comment dates an issue as it dates a pull request (#8177), so the row
// can say how long an outside contributor has waited without a read of the forge.

func commentOnIssueSeven(at int64) Fact {
	f := Fact{Kind: FactComment, Forge: ForgeGitHub, Repo: "o/a", Number: 7, At: at}
	f.Comment = CommentFact{Author: "maintainer"}

	return f
}

func issueSeven(b board) Issue {
	for _, i := range b.snap.Issues {
		if i.Forge == ForgeGitHub && i.Repo == "o/a" && i.Number == 7 {
			return i
		}
	}

	return Issue{}
}

func TestApply_AProvenCommentDatesItsIssueAndNamesItsAuthor(t *testing.T) {
	before := factBoard()

	b, eff := trustedComment(before, commentOnIssueSeven(thenUnix))

	assert.True(t, eff.wrote)
	got := issueSeven(b)
	require.NotNil(t, got.LastCommentAt)
	assert.Equal(t, thenUnix, got.LastCommentAt.Unix())
	assert.Equal(t, "maintainer", got.LastCommentBy)
	assert.Nil(t, issueSeven(before).LastCommentAt, "the board it was applied to is left as it was")
}

func TestApply_ACommentOnAnIssueThatIsNotNewerOrNotProvenIsNotShown(t *testing.T) {
	older := factBoard()
	at := time.Unix(thenUnix, 0).UTC()
	for i := range older.snap.Issues {
		if older.snap.Issues[i].Number == 7 && older.snap.Issues[i].Repo == "o/a" {
			older.snap.Issues[i].LastCommentAt, older.snap.Issues[i].LastCommentBy = &at, "stranger"
		}
	}

	b, _ := trustedComment(older, commentOnIssueSeven(thenUnix-60))
	assert.Equal(t, "stranger", issueSeven(b).LastCommentBy, "one no newer than the row changes nothing")

	b, _ = apply(factBoard(), factArrived{fact: commentOnIssueSeven(thenUnix), seq: 8}, applyNow)
	assert.Nil(t, issueSeven(b).LastCommentAt, "a forge not yet proven reliable only has its comment compared")
}

func TestApply_AReadBegunBeforeAShownIssueCommentKeepsItAndALaterOneDecides(t *testing.T) {
	b, _ := trustedComment(factBoard(), commentOnIssueSeven(thenUnix))
	read := func(seq uint64) change {
		return completeRead(seq, func(r *Result) { r.Issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7}} })
	}

	b, _ = apply(b, read(8), applyNow)
	require.NotNil(t, issueSeven(b).LastCommentAt)
	assert.Equal(t, "maintainer", issueSeven(b).LastCommentBy)

	b, _ = apply(b, read(9), applyNow)
	assert.Nil(t, issueSeven(b).LastCommentAt, "a later read decides, as after a deleted comment")
}

func TestKeepShownComments_IgnoresAnIssueCommentADayOld(t *testing.T) {
	b, _ := trustedComment(factBoard(), commentOnIssueSeven(thenUnix))
	issues := []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7}}

	b.keepShownComments(nil, issues, 8, applyNow.Add(pendingLife))

	assert.Nil(t, issues[0].LastCommentAt)
}

func TestApply_AnOlderReadThatSawALaterIssueCommentKeepsIt(t *testing.T) {
	b, _ := trustedComment(factBoard(), commentOnIssueSeven(thenUnix))
	later := time.Unix(thenUnix+60, 0).UTC()

	b, _ = apply(b, completeRead(8, func(r *Result) {
		r.Issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7, LastCommentAt: &later, LastCommentBy: "stranger"}}
	}), applyNow)

	assert.Equal(t, thenUnix+60, issueSeven(b).LastCommentAt.Unix())
	assert.Equal(t, "stranger", issueSeven(b).LastCommentBy)
}
