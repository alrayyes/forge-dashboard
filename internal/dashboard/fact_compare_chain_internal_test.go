package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	thirdSHA  = "3333333333333333333333333333333333333333"
	fourthSHA = "4444444444444444444444444444444444444444"
)

// Several pushes can land before the read that follows a delivery, and their own
// deliveries can arrive after it was compared, in any order and with other reads
// in between. The read then holds a tip the branch reached after the first push.
func TestApply_LaterPushesThatLeadToTheTipReadWithdrawTheDifference(t *testing.T) {
	first := push("feature", factSHA, "base")
	second := push("feature", factOtherSHA, factSHA)
	third := push("feature", thirdSHA, factOtherSHA)

	for name, tc := range map[string]struct {
		later []Fact
		reads bool
	}{
		"in order":                {later: []Fact{second, third}},
		"out of order":            {later: []Fact{third, second}},
		"a read between the two":  {later: []Fact{second, third}, reads: true},
		"a force push at the end": {later: []Fact{second, push("feature", thirdSHA, factOtherSHA)}},
	} {
		t.Run(name, func(t *testing.T) {
			b, eff := apply(deliver(factBoard(), 5, first), headAt(7, thirdSHA), applyNow)
			require.Len(t, eff.compared, 1)
			was := eff.compared[0]

			var withdrawn []Comparison
			for i, f := range tc.later {
				var got effects
				b, got = apply(b, factArrived{fact: f, seq: 8}, applyNow)
				withdrawn = append(withdrawn, got.withdrawn...)
				if tc.reads && i == 0 {
					b, _ = apply(b, headAt(9, thirdSHA), applyNow)
				}
			}

			assert.Contains(t, withdrawn, was)
		})
	}
}

// Later pushes that never reach the commit the read held explain nothing.
func TestApply_LaterPushesThatMissTheTipReadLeaveTheDifference(t *testing.T) {
	b, eff := apply(deliver(factBoard(), 5, push("feature", factSHA, "base")), headAt(7, fourthSHA), applyNow)
	require.Len(t, eff.compared, 1)

	for _, f := range []Fact{push("feature", factOtherSHA, factSHA), push("feature", thirdSHA, factOtherSHA)} {
		var got effects
		b, got = apply(b, factArrived{fact: f, seq: 8}, applyNow)
		assert.Empty(t, got.withdrawn)
	}
}

// A read holding a tip from two or more pushes back has not caught up, which a
// rewrite of the branch doesn't look like. It is named apart, so the record
// still tells the two once the logs naming the commits are gone.
func TestApply_AReadAtAnEarlierTipIsNamedSo(t *testing.T) {
	first := push("feature", factSHA, "base")
	second := push("feature", factOtherSHA, factSHA)
	third := push("feature", thirdSHA, factOtherSHA)

	for name, tc := range map[string]struct {
		waiting bool
		read    string
		field   string
	}{
		"two pushes back":                    {read: factSHA, field: "head commit earlier"},
		"before the first push seen":         {read: "base", field: "head commit earlier"},
		"two back, none compared in between": {waiting: true, read: factSHA, field: "head commit earlier"},
		"the tip just before":                {read: factOtherSHA, field: "head commit behind"},
		"a commit no push named":             {read: fourthSHA, field: "head commit"},
	} {
		t.Run(name, func(t *testing.T) {
			b := factBoard()
			for i, f := range []Fact{first, second} {
				b = deliver(b, uint64(5+2*i), f)
				if !tc.waiting {
					b, _ = apply(b, headAt(uint64(6+2*i), f.Commit), applyNow)
				}
			}
			b = deliver(b, 9, third)
			_, eff := apply(b, headAt(10, tc.read), applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, tc.field, pushField(eff.compared[0]))
		})
	}
}

// Keeping a push whose difference is unexplained must not take a later push
// back to an earlier commit for a late copy of an older one.
func TestApply_AnUnexplainedPushDoesNotHideAForcePushBack(t *testing.T) {
	b, _ := apply(deliver(factBoard(), 5, push("feature", factOtherSHA, factSHA)), headAt(7, fourthSHA), applyNow)
	b = deliver(b, 8, push("feature", thirdSHA, factOtherSHA))
	b, _ = apply(b, headAt(9, thirdSHA), applyNow)

	b = deliver(b, 10, push("feature", factSHA, thirdSHA))
	_, eff := apply(b, headAt(11, factSHA), applyNow)

	require.Len(t, eff.compared, 1)
	assert.False(t, eff.compared[0].Differs)
}
