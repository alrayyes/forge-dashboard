package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A Forgejo Source is a GenericSource, so a merge-stack job reaches the client
// only through what it forwards.
var _ dashboard.StackMemberClient = (*dashboard.GenericSource)(nil)

type stackClient2 struct {
	fakeForgeClient
	retargeted string
}

func (c *stackClient2) PullRequestBase(context.Context, string, string, int) (string, error) {
	return "feat-1", nil
}

func (c *stackClient2) RetargetPullRequest(_ context.Context, _, _ string, _ int, base string) (bool, error) {
	c.retargeted = base

	return true, nil
}

func (c *stackClient2) ReadStackMember(context.Context, string, string, int) (dashboard.StackMemberState, error) {
	return dashboard.StackMemberState{HeadSHA: "h1"}, nil
}

func (c *stackClient2) ReadStackMemberChecks(context.Context, string, string, int, dashboard.StackMemberState) (dashboard.CIStatus, error) {
	return dashboard.CISuccess, nil
}

func (c *stackClient2) ReadStackMemberArmed(context.Context, string, string, int) (bool, error) {
	return true, nil
}

func (c *stackClient2) MergePullRequest(context.Context, string, string, int, string) error {
	return nil
}

func TestGenericSource_RetargetsThroughTheClient(t *testing.T) {
	t.Parallel()
	client := &stackClient2{}
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 4)

	_, retargetErr := source.RetargetPullRequest(t.Context(), "o", "r", 5, "main")
	require.NoError(t, retargetErr)
	assert.Equal(t, "main", client.retargeted)
}

func TestGenericSource_ReadsAStackMemberThroughTheClient(t *testing.T) {
	t.Parallel()
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, &stackClient2{}, 4)

	st, err := source.ReadStackMember(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.Equal(t, "h1", st.HeadSHA)
}

func TestGenericSource_ReadsTheArmedStateThroughTheClient(t *testing.T) {
	t.Parallel()
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, &stackClient2{}, 4)

	armed, err := source.ReadStackMemberArmed(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.True(t, armed)
}

// A client that says it in the pull request read has nothing to add: not armed
// is the answer, and asking again costs nothing.
func TestGenericSource_AClientWithoutTheArmedReadIsNotArmed(t *testing.T) {
	t.Parallel()
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, &fakeForgeClient{}, 4)

	armed, err := source.ReadStackMemberArmed(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.False(t, armed)
}

func TestGenericSource_AClientThatCannotRetargetSaysSo(t *testing.T) {
	t.Parallel()
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, &fakeForgeClient{}, 4)

	_, err := source.RetargetPullRequest(t.Context(), "o", "r", 5, "main")

	assert.Error(t, err)
}
