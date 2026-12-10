package github_test

import (
	"context"
	"errors"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// readingInstallation owns only the repos in has; any other repo is Not Found.
// It counts the calls it was asked.
type readingInstallation struct {
	fakeInstallation
	n     int
	has   string
	calls *int
}

func (r readingInstallation) GetPullRequestDetails(_ context.Context, owner, name string, _ int) (dashboard.PullRequestDetails, error) {
	*r.calls++
	if owner+"/"+name != r.has {
		return dashboard.PullRequestDetails{}, &dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: errors.New("Could not resolve to a Repository")}
	}

	return dashboard.PullRequestDetails{CommentCount: r.n}, nil
}

func probeMulti(calls *[2]int, memory *github.RouteMemory) *github.Multi {
	return github.NewMultiWithMemory([]github.Member{
		{ID: 1, Source: readingInstallation{fakeInstallation: fakeInstallation{answered("alice/a", 10)}, n: 1, has: "alice/a", calls: &calls[0]}},
		{ID: 2, Source: readingInstallation{fakeInstallation: fakeInstallation{answered("acme/b", 10)}, n: 2, has: "acme/b", calls: &calls[1]}},
	}, memory)
}

// Just after a start nothing has been fetched, so no route is known. A read
// still finds the repo by asking the installations in turn.
func TestMulti_AReadOfAnUnroutedRepoTriesTheOtherInstallations(t *testing.T) {
	var calls [2]int
	m := probeMulti(&calls, github.NewRouteMemory())

	got, err := m.GetPullRequestDetails(t.Context(), "acme", "b", 1)

	require.NoError(t, err)
	assert.Equal(t, 2, got.CommentCount)
	assert.Equal(t, [2]int{1, 1}, calls, "one extra request, not a loop")
}

func TestMulti_AReadOfARoutedRepoAsksOnlyItsInstallation(t *testing.T) {
	var calls [2]int
	m := probeMulti(&calls, github.NewRouteMemory())
	m.Fetch(t.Context())

	got, err := m.GetPullRequestDetails(t.Context(), "acme", "b", 1)

	require.NoError(t, err)
	assert.Equal(t, 2, got.CommentCount)
	assert.Equal(t, [2]int{0, 1}, calls)
}

// A repo no installation can read stays Not Found and names no installation.
func TestMulti_ARepoNoInstallationCanReadStaysNotFound(t *testing.T) {
	var calls [2]int
	m := probeMulti(&calls, github.NewRouteMemory())

	_, err := m.GetPullRequestDetails(t.Context(), "nobody", "x", 1)

	var ce *dashboard.ClientError
	require.ErrorAs(t, err, &ce)
	assert.Equal(t, dashboard.ForgeErrorNotFound, ce.Kind)
	assert.NotContains(t, err.Error(), "installation")
	assert.Equal(t, [2]int{1, 1}, calls)
}

// A write on a fresh Multi uses the remembered route, and still refuses a repo
// the memory does not know.
func TestMulti_AWriteOnAFreshMultiUsesTheSharedMemory(t *testing.T) {
	memory := github.NewRouteMemory()
	build := func() *github.Multi {
		return github.NewMultiWithMemory([]github.Member{
			{ID: 1, Source: actingInstallation{fakeInstallation: fakeInstallation{answered("alice/a", 10)}, id: "one"}},
			{ID: 2, Source: actingInstallation{fakeInstallation: fakeInstallation{answered("acme/b", 10)}, id: "two"}},
		}, memory)
	}
	build().Fetch(t.Context())

	fresh := build()
	err := fresh.MergePullRequest(t.Context(), "acme", "b", 1, "sha")
	require.EqualError(t, err, "two")
	err = fresh.MergePullRequest(t.Context(), "nobody", "x", 1, "sha")
	assert.ErrorIs(t, err, github.ErrUnknownRepository)
}
