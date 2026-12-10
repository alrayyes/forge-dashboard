package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

// A Multi built per request has never fetched. Sharing a RouteMemory lets it
// route a repo to the installation an earlier Multi saw report it.
func TestMulti_ANewMultiRoutesFromTheSharedMemory(t *testing.T) {
	memory := github.NewRouteMemory()
	build := func() *github.Multi {
		return github.NewMultiWithMemory([]github.Member{
			{ID: 1, Source: fakeInstallation{answered("alice/a", 4000)}},
			{ID: 2, Source: fakeInstallation{answered("acme/b", 100)}},
		}, memory)
	}

	build().Fetch(t.Context())

	fresh := build()
	assert.Equal(t, int64(2), fresh.Owner("acme", "b").ID)
	assert.Equal(t, int64(1), fresh.Owner("alice", "a").ID)
	assert.Equal(t, int64(1), fresh.Owner("nobody", "x").ID)
}

func TestMulti_MemoryOfAnInstallationThatIsGoneFallsBackToTheFirst(t *testing.T) {
	memory := github.NewRouteMemory()
	github.NewMultiWithMemory([]github.Member{
		{ID: 1, Source: fakeInstallation{answered("alice/a", 4000)}},
		{ID: 2, Source: fakeInstallation{answered("acme/b", 100)}},
	}, memory).Fetch(t.Context())

	only := github.NewMultiWithMemory([]github.Member{{ID: 1, Source: fakeInstallation{answered("alice/a", 4000)}}}, memory)

	assert.Equal(t, int64(1), only.Owner("acme", "b").ID)
}
