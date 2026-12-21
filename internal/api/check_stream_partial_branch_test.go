package api_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// failedFact is a delivery that said the head's test job failed.
func failedFact(head string) dashboard.CheckFact {
	return dashboard.CheckFact{
		Forge: dashboard.ForgeGitHub, Repo: keptBranchRepo, Commit: head, Source: "workflow", Name: "test",
		RunID: 11, Attempt: 1, JobID: 21, URL: "https://github.com/" + keptBranchRepo + "/actions/runs/11/job/21",
		Status: dashboard.CheckStatusCompleted, Conclusion: dashboard.CheckConclusionFailure,
	}
}

func TestCheckStream_AColdMainBranchShowsTheHeldFactsAtOnceAndTheReadCompletesThem(t *testing.T) {
	t.Parallel()
	source := &keptBranchSource{gate: make(chan struct{})}
	s := openKeptBranchStreamOver(t, source)
	s.svc.RecordCheckFacts([]dashboard.CheckFact{failedFact(keptBranchHead)})

	partial := s.post(watchKeptBranch, true)

	require.Len(t, partial, 1, "the list from facts arrives while the read is still held")
	assert.Equal(t, true, partial[0]["partial"])
	assert.Equal(t, true, partial[0]["final"])
	got := partial[0]["checks"].([]any)[0].(map[string]any)
	assert.Equal(t, "test", got["name"])
	assert.Equal(t, "failure", got["conclusion"])
	assert.NotContains(t, got, "required", "a delivery cannot say what protection requires")
	assert.NotContains(t, got, "excerpt")
	close(source.gate)
	complete := (&checkFeed{events: s.events}).nextListing(t)
	assert.NotContains(t, complete[len(complete)-1], "partial")
	for _, ev := range complete {
		assert.NotContains(t, ev, "partial")
	}
	assert.Equal(t, true, complete[0]["checks"].([]any)[0].(map[string]any)["required"], "the read brings what facts lack")
	assert.EqualValues(t, 1, source.listed.Load(), "the read still ran")
}

func TestCheckStream_AColdMainBranchWithNoFactsHasNoPartialListing(t *testing.T) {
	t.Parallel()
	s := openKeptBranchStream(t)

	events := s.post(watchKeptBranch, true)

	for _, ev := range events {
		assert.NotContains(t, ev, "partial")
	}
}

func TestCheckStream_AGoodKeptCopyIsTheWholeListNotAPartialOne(t *testing.T) {
	t.Parallel()
	s := openKeptBranchStream(t)
	s.post(watchKeptBranch, true)
	s.post(unwatchKeptBranch, false)
	s.svc.RecordCheckFacts([]dashboard.CheckFact{failedFact(keptBranchHead[:7])})

	events := s.post(watchKeptBranch, true)

	for _, ev := range events {
		assert.NotContains(t, ev, "partial")
	}
	assert.EqualValues(t, 1, s.source.listed.Load(), "a good kept copy still opens with no read")
}
