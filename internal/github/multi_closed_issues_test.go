package github_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.ClosedIssueReader = (*github.Multi)(nil)

// closedMember is an installation that sees one repo and says it had one issue
// closed there.
type closedMember struct {
	repo string

	mu    sync.Mutex
	asked []string
}

func (m *closedMember) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (m *closedMember) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: m.repo}},
	}
}

func (m *closedMember) ReadClosedIssues(_ context.Context, repos []string, _ time.Time) ([]dashboard.ClosedIssue, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.asked = repos

	return []dashboard.ClosedIssue{{Forge: dashboard.ForgeGitHub, Repo: m.repo, Number: 1}}, nil
}

func (m *closedMember) askedRepos() []string {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.asked
}

func twoClosedMembers(t *testing.T) (*github.Multi, *closedMember) {
	t.Helper()

	a, b := &closedMember{repo: "acme/a"}, &closedMember{repo: "other/b"}
	m := github.NewMulti([]github.Member{{ID: 1, Source: a}, {ID: 2, Source: b}})
	m.Fetch(t.Context())

	return m, a
}

func TestMulti_ReadClosedIssues_JoinsWhatEachInstallationRead(t *testing.T) {
	t.Parallel()

	m, _ := twoClosedMembers(t)

	got, err := m.ReadClosedIssues(t.Context(), []string{"acme/a", "other/b"}, time.Now())

	require.NoError(t, err)
	assert.Len(t, got, 2)
}

func TestMulti_ReadClosedIssues_AsksAnInstallationOnlyAboutItsOwnRepos(t *testing.T) {
	t.Parallel()

	m, a := twoClosedMembers(t)

	_, err := m.ReadClosedIssues(t.Context(), []string{"acme/a", "other/b"}, time.Now())

	require.NoError(t, err)
	assert.Equal(t, []string{"acme/a"}, a.askedRepos())
}

func TestMulti_ReadClosedIssues_AnInstallationThatCannotReadFailsTheRead(t *testing.T) {
	t.Parallel()

	m := github.NewMulti([]github.Member{{ID: 1, Source: fakeInstallation{answered("acme/a", 1)}}})
	m.Fetch(t.Context())

	_, err := m.ReadClosedIssues(t.Context(), []string{"acme/a"}, time.Now())

	assert.Error(t, err)
}
