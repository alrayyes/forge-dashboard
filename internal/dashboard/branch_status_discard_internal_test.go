package dashboard

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type discardLog struct {
	changes  []BranchStatusChange
	discards []BranchStatusDiscard
}

func (l *discardLog) RecordBranchStatusChange(_ context.Context, c BranchStatusChange) {
	l.changes = append(l.changes, c)
}

func (l *discardLog) RecordBranchStatusDiscard(_ context.Context, d BranchStatusDiscard) {
	l.discards = append(l.discards, d)
}

func branchReadOf(seq uint64, status MainBranchStatus) branchRead {
	return branchRead{forge: ForgeGitHub, seq: seq, fullName: "o/a", branch: MainBranch{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", Status: status}}
}

// A poll that began before a webhook's read but landed after it is dropped by
// the board, and the log says so, naming what it kept (#7919).
func TestAggregator_APollOvertakenByAWebhookIsRecordedAsDiscarded(t *testing.T) {
	t.Parallel()
	log := &discardLog{}
	agg := NewAggregator([]Source{githubSource{}}, WithBranchStatusRecorder(log))
	agg.board = applyBoard()
	agg.snap.MainBranches = []MainBranch{{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", Status: MainBranchRunning}}
	webhook := apistats.WithKind(t.Context(), apistats.KindScopedWebhook)
	poll := apistats.WithKind(t.Context(), apistats.KindCIPoll)

	agg.mergeRead(webhook, ForgeGitHub, 2, readRows{}, branchReadOf(2, MainBranchPassed))
	agg.mergeRead(poll, ForgeGitHub, 1, readRows{}, branchReadOf(1, MainBranchFailed))

	require.Len(t, log.changes, 1, "the poll's older answer changed nothing")
	assert.Equal(t, MainBranchPassed, log.changes[0].To)
	require.Len(t, log.discards, 1)
	d := log.discards[0]
	assert.Equal(t, "o/a", d.Repo)
	assert.Equal(t, "main", d.Branch)
	assert.Equal(t, BranchSourcePoll, d.Source)
	assert.Equal(t, BranchSourceWebhook, d.KeptSource)
	assert.False(t, d.At.IsZero())
	assert.False(t, d.KeptAt.IsZero())
	assert.Equal(t, MainBranchPassed, agg.snap.MainBranches[0].Status)
}

// A full refresh that began before a webhook's read but landed after it is
// dropped for that row, and the log says so with both times (#7927).
func TestAggregator_AFullRefreshOvertakenByAWebhookIsRecordedAsDiscarded(t *testing.T) {
	t.Parallel()
	log := &discardLog{}
	agg := NewAggregator([]Source{githubSource{}}, WithBranchStatusRecorder(log))
	agg.board = applyBoard()
	agg.snap.MainBranches = []MainBranch{{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", Status: MainBranchRunning}}
	webhook := apistats.WithKind(t.Context(), apistats.KindScopedWebhook)
	read := readOfAll()
	read.result.MainBranches = []MainBranch{{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", Status: MainBranchFailed}}

	webhookRow := MainBranch{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", Status: MainBranchPassed}
	agg.mergeRead(webhook, ForgeGitHub, 2, readRows{}, repoRead{forge: ForgeGitHub, seq: 2, fullName: "o/a", branch: &webhookRow, branchOK: true})
	agg.mergeRead(t.Context(), ForgeGitHub, 1, readRows{}, fullRead{seq: 1, forges: []forgeRead{read}})

	require.Len(t, log.changes, 1, "only the webhook's read changed the status")
	require.Len(t, log.discards, 1)
	d := log.discards[0]
	assert.Equal(t, "o/a", d.Repo)
	assert.Equal(t, "main", d.Branch)
	assert.Equal(t, BranchSourceRefresh, d.Source)
	assert.Equal(t, BranchSourceWebhook, d.KeptSource)
	assert.False(t, d.At.IsZero())
	assert.False(t, d.KeptAt.IsZero())
	assert.Equal(t, MainBranchPassed, agg.snap.MainBranches[0].Status)
}

// A forge's late read, the part of a full refresh answered after the pass, says
// so when it moves a default branch's status (#7927).
func TestAggregator_ALateReadThatMovesABranchStatusIsRecordedFromARefresh(t *testing.T) {
	t.Parallel()
	log := &discardLog{}
	agg := NewAggregator([]Source{githubSource{}}, WithBranchStatusRecorder(log))
	agg.snap.MainBranches = []MainBranch{{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", Status: MainBranchRunning}}
	f := leftBehind(agg, 3)
	res := Result{
		Health:       ForgeHealth{Forge: ForgeGitHub, Reachable: true},
		Repos:        []Repo{{Forge: ForgeGitHub, FullName: "o/a"}},
		MainBranches: []MainBranch{{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", Status: MainBranchPassed}},
	}

	agg.applyLate(t.Context(), f, sourceResult{Result: res, asked: true})

	require.Len(t, log.changes, 1)
	c := log.changes[0]
	assert.Equal(t, "o/a", c.Repo)
	assert.Equal(t, MainBranchRunning, c.From)
	assert.Equal(t, MainBranchPassed, c.To)
	assert.Equal(t, BranchSourceRefresh, c.Source)
	assert.Empty(t, log.discards)
}
