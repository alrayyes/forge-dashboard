package api_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// finish is what the webhook handler records when the job's check run
// completes: the delivery, then the fact it carried.
func (s *keptStream) finish(conclusion string) {
	s.svc.RecordCheckDelivery(dashboard.ForgeGitHub, keptChecksRepo, keptChecksHead)
	s.svc.RecordCheckFacts([]dashboard.CheckFact{{
		Forge: dashboard.ForgeGitHub, Repo: keptChecksRepo, Commit: keptChecksHead, Source: "workflow",
		Name: "test", RunID: 11, Attempt: 1, JobID: 21,
		Status: dashboard.CheckStatusCompleted, Conclusion: dashboard.CheckConclusion(conclusion),
	}})
}

// moveRow changes the board row, as a finished check does, so the stream lists
// the pull request again, and answers the run events that brings.
func (s *keptStream) moveRow(t *testing.T) []map[string]any {
	t.Helper()
	s.source.moved.Add(1)
	s.svc.RefreshNow(context.Background())

	return (&checkFeed{events: s.events}).nextListing(t)
}

func conclusionOf(t *testing.T, events []map[string]any) string {
	t.Helper()
	require.NotEmpty(t, events)
	checks, _ := events[0]["checks"].([]any)
	require.NotEmpty(t, checks)

	return fmt.Sprint(checks[0].(map[string]any)["conclusion"])
}

// A running pipeline finishes its checks one by one, and each finish moves the
// row. Every list after the first comes from what the deliveries said.
func TestCheckStream_ARowChangeAfterAFinishedCheckListsFromFactsNotTheForge(t *testing.T) {
	t.Parallel()
	s := openKeptStream(t)
	s.source.running.Store(true)
	s.get(false)
	s.watch(t, watchKeptPR)
	s.finish("failure")

	events := s.moveRow(t)

	assert.Equal(t, "failure", conclusionOf(t, events))
	assert.EqualValues(t, 1, s.source.listed.Load(), "the forge was read once, before the check finished")
}

func TestCheckStream_ASecondRowChangeStillListsFromFacts(t *testing.T) {
	t.Parallel()
	s := openKeptStream(t)
	s.source.running.Store(true)
	s.get(false)
	s.watch(t, watchKeptPR)
	s.finish("failure")
	s.moveRow(t)

	events := s.moveRow(t)

	assert.Equal(t, "failure", conclusionOf(t, events))
	assert.EqualValues(t, 1, s.source.listed.Load())
}

// The row moved and no delivery explains it: one never arrived. The list is
// read once, and that read is what later lists are built on.
func TestCheckStream_ARowChangeWithNoDeliveryReadsTheForgeOnceAndKeepsTheRead(t *testing.T) {
	t.Parallel()
	s := openKeptStream(t)
	s.source.running.Store(true)
	s.get(false)
	s.watch(t, watchKeptPR)

	s.moveRow(t)
	require.EqualValues(t, 2, s.source.listed.Load(), "a missed delivery costs one read")

	s.finish("failure")
	events := s.moveRow(t)

	assert.Equal(t, "failure", conclusionOf(t, events))
	assert.EqualValues(t, 2, s.source.listed.Load(), "the read refilled the copy, so the next change needs none")
}
