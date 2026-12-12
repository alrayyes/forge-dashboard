package github_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A merge-stack job asks the composite for everything a forge client gives it.
var _ dashboard.StackMemberClient = (*github.Multi)(nil)

func (a actingInstallation) PullRequestBase(context.Context, string, string, int) (string, error) {
	return "base-of-" + a.id, nil
}

func (a actingInstallation) RetargetPullRequest(context.Context, string, string, int, string) (bool, error) {
	return true, assertedError(a.id + ":retarget")
}

func (a actingInstallation) ReadStackMember(context.Context, string, string, int) (dashboard.StackMemberState, error) {
	return dashboard.StackMemberState{Base: a.id}, nil
}

func (a actingInstallation) ReadStackMemberChecks(context.Context, string, string, int, dashboard.StackMemberState) (dashboard.CIStatus, error) {
	return dashboard.CIPending, nil
}

func TestMulti_ARetargetGoesToTheInstallationThatOwnsTheRepo(t *testing.T) {
	m := twoActing(t)

	_, err := m.RetargetPullRequest(t.Context(), "acme", "b", 1, "main")
	require.EqualError(t, err, "two:retarget")
}

func TestMulti_AStackMemberIsReadByTheInstallationThatOwnsTheRepo(t *testing.T) {
	m := twoActing(t)

	st, err := m.ReadStackMember(t.Context(), "alice", "a", 1)

	require.NoError(t, err)
	assert.Equal(t, "one", st.Base)
}

func TestMulti_TheBaseIsReadByTheInstallationThatOwnsTheRepo(t *testing.T) {
	m := twoActing(t)

	base, err := m.PullRequestBase(t.Context(), "acme", "b", 1)

	require.NoError(t, err)
	assert.Equal(t, "base-of-two", base)
}

func TestMulti_AStackMemberChecksAreReadThroughTheOwner(t *testing.T) {
	m := twoActing(t)

	ci, err := m.ReadStackMemberChecks(t.Context(), "acme", "b", 1, dashboard.StackMemberState{})

	require.NoError(t, err)
	assert.Equal(t, dashboard.CIPending, ci)
}
