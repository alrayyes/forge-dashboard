package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// stackClient is a forge client: it reads a member in one call, and reads the
// checks and the armed flag in separate ones, counting each.
type stackClient struct {
	stackForge
	read                    dashboard.StackMemberState
	checks                  dashboard.CIStatus
	armed                   bool
	reads, checkReads, arms int
}

func (c *stackClient) ReadStackMember(context.Context, string, string, int) (dashboard.StackMemberState, error) {
	c.reads++

	return c.read, nil
}

func (c *stackClient) ReadStackMemberChecks(context.Context, string, string, int, dashboard.StackMemberState) (dashboard.CIStatus, error) {
	c.checkReads++

	return c.checks, nil
}

func (c *stackClient) ReadStackMemberArmed(context.Context, string, string, int) (bool, error) {
	c.arms++

	return c.armed, nil
}

func facts(pr dashboard.PullRequest, found bool) func(dashboard.Forge, string, int) (dashboard.PullRequest, bool) {
	return func(dashboard.Forge, string, int) (dashboard.PullRequest, bool) { return pr, found }
}

func memberOn(head string) dashboard.StackMemberState {
	return dashboard.StackMemberState{Base: "main", HeadSHA: head}
}

func TestStackForge_ReadsTheChecksWhenTheServerHoldsNoFact(t *testing.T) {
	t.Parallel()
	c := &stackClient{read: memberOn("h1"), checks: dashboard.CISuccess}
	f := dashboard.NewStackForge(dashboard.ForgeGitHub, c, facts(dashboard.PullRequest{}, false))

	st, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.Equal(t, dashboard.CISuccess, st.CI)
}

func TestStackForge_TakesPendingFromTheServerWhenTheSnapshotMatchesTheForgesHeadAndBase(t *testing.T) {
	t.Parallel()
	c := &stackClient{read: memberOn("h1"), checks: dashboard.CISuccess}
	pr := dashboard.PullRequest{HeadSHA: "h1", BaseBranch: "main", CI: dashboard.CIPending}
	f := dashboard.NewStackForge(dashboard.ForgeGitHub, c, facts(pr, true))

	st, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.Equal(t, dashboard.CIPending, st.CI)
}

func TestStackForge_SpendsNoChecksRequestWhenTheServerKnowsTheChecksAreRunning(t *testing.T) {
	t.Parallel()
	c := &stackClient{read: memberOn("h1")}
	pr := dashboard.PullRequest{HeadSHA: "h1", BaseBranch: "main", CI: dashboard.CIPending}
	f := dashboard.NewStackForge(dashboard.ForgeGitHub, c, facts(pr, true))

	_, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.Zero(t, c.checkReads)
}

func TestStackForge_IgnoresASnapshotRowOfAnotherHead(t *testing.T) {
	t.Parallel()
	c := &stackClient{read: memberOn("h2"), checks: dashboard.CISuccess}
	pr := dashboard.PullRequest{HeadSHA: "h1", BaseBranch: "main", CI: dashboard.CIPending}
	f := dashboard.NewStackForge(dashboard.ForgeGitHub, c, facts(pr, true))

	st, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.Equal(t, dashboard.CISuccess, st.CI)
}

func TestStackForge_NeverTakesSuccessFromTheServer(t *testing.T) {
	t.Parallel()
	c := &stackClient{read: memberOn("h1"), checks: dashboard.CIPending}
	pr := dashboard.PullRequest{HeadSHA: "h1", BaseBranch: "main", CI: dashboard.CISuccess}
	f := dashboard.NewStackForge(dashboard.ForgeGitHub, c, facts(pr, true))

	st, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.Equal(t, dashboard.CIPending, st.CI, "a green row may predate the base change, so the forge is asked")
}

func TestStackForge_SpendsNoChecksRequestOnAMergedMember(t *testing.T) {
	t.Parallel()
	read := memberOn("h1")
	read.Merged = true
	c := &stackClient{read: read}
	f := dashboard.NewStackForge(dashboard.ForgeGitHub, c, facts(dashboard.PullRequest{}, false))

	_, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.Zero(t, c.checkReads)
}

func TestStackForge_AsksTheForgeForTheArmedFlagWhenTheServerDoesNotKnowIt(t *testing.T) {
	t.Parallel()
	c := &stackClient{read: memberOn("h1"), armed: true, checks: dashboard.CISuccess}
	f := dashboard.NewStackForge(dashboard.ForgeForgejo, c, facts(dashboard.PullRequest{}, false))

	st, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.True(t, st.AutoMergeArmed)
}

func TestStackForge_ReadsTheArmedFlagFreshWhateverTheRowSays(t *testing.T) {
	t.Parallel()
	c := &stackClient{read: memberOn("h1"), checks: dashboard.CISuccess}
	on := true
	pr := dashboard.PullRequest{HeadSHA: "h1", BaseBranch: "main", AutoMergeEnabled: &on}
	f := dashboard.NewStackForge(dashboard.ForgeForgejo, c, facts(pr, true))

	_, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.Equal(t, 1, c.arms)
}

func TestStackForge_ARowSayingArmedDoesNotOverrideAForgeSayingNot(t *testing.T) {
	t.Parallel()
	c := &stackClient{read: memberOn("h1"), checks: dashboard.CISuccess}
	on := true
	pr := dashboard.PullRequest{HeadSHA: "h1", BaseBranch: "main", AutoMergeEnabled: &on}
	f := dashboard.NewStackForge(dashboard.ForgeForgejo, c, facts(pr, true))

	st, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.False(t, st.AutoMergeArmed)
}

func TestStackForge_ARowSayingNotArmedDoesNotLetAnArmedChildThrough(t *testing.T) {
	t.Parallel()
	c := &stackClient{read: memberOn("h1"), armed: true, checks: dashboard.CISuccess}
	off := false
	pr := dashboard.PullRequest{HeadSHA: "h1", BaseBranch: "main", AutoMergeEnabled: &off}
	f := dashboard.NewStackForge(dashboard.ForgeForgejo, c, facts(pr, true))

	st, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.True(t, st.AutoMergeArmed)
}

func TestStackForge_IgnoresARowOfTheSameHeadOnAnotherBase(t *testing.T) {
	t.Parallel()
	c := &stackClient{read: memberOn("h1"), checks: dashboard.CISuccess}
	pr := dashboard.PullRequest{HeadSHA: "h1", BaseBranch: "feat-1", CI: dashboard.CIPending}
	f := dashboard.NewStackForge(dashboard.ForgeGitHub, c, facts(pr, true))

	st, err := f.StackMember(t.Context(), "o", "r", 2)

	require.NoError(t, err)
	assert.Equal(t, dashboard.CISuccess, st.CI, "a row of the old base says nothing of the new")
}
