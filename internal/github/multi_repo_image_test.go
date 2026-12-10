package github_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.RepoFileReader = (*github.Multi)(nil)

type fileReadingInstallation struct {
	actingInstallation
}

func (f fileReadingInstallation) ReadRepoImage(context.Context, string, string, string, string, int) ([]byte, error) {
	return []byte(f.id), nil
}

func twoFileReaders(t *testing.T) *github.Multi {
	t.Helper()
	a := fileReadingInstallation{actingInstallation{fakeInstallation: fakeInstallation{answered("alice/a", 10)}, id: "one"}}
	b := fileReadingInstallation{actingInstallation{fakeInstallation: fakeInstallation{answered("acme/b", 10)}, id: "two"}}
	m := github.NewMulti([]github.Member{{ID: 1, Source: a}, {ID: 2, Source: b}})
	m.Fetch(t.Context())

	return m
}

func TestMulti_ReadRepoImageGoesToTheInstallationThatOwnsTheRepo(t *testing.T) {
	m := twoFileReaders(t)

	got, err := m.ReadRepoImage(t.Context(), "acme", "b", "main", "a.png", 10)

	require.NoError(t, err)
	assert.Equal(t, []byte("two"), got)
}

func TestMulti_ReadRepoImageRefusesARepoNoInstallationHasReported(t *testing.T) {
	m := twoFileReaders(t)

	_, err := m.ReadRepoImage(t.Context(), "stranger", "repo", "main", "a.png", 10)

	require.ErrorIs(t, err, github.ErrUnknownRepository)
}
