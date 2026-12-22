package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A Forgejo Source is a GenericSource, so reading access has to be forwarded to
// the client or the hourly read would never find a reader.
var _ dashboard.AccessReader = (*dashboard.GenericSource)(nil)

type fakeAccessClient struct {
	fakeForgeClient
	access dashboard.RepoAccess
	err    error
}

func (f *fakeAccessClient) ReadRepoAccess(context.Context, string, string) (dashboard.RepoAccess, error) {
	return f.access, f.err
}

func TestGenericSource_ReadRepoAccess_DelegatesToClient(t *testing.T) {
	t.Parallel()
	client := &fakeAccessClient{access: dashboard.RepoAccess{Collaborators: []string{"alice"}}}
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 4)

	got, err := source.ReadRepoAccess(t.Context(), "demo-lab", "infra")

	require.NoError(t, err)
	assert.Equal(t, client.access, got)
}

func TestGenericSource_ReadRepoAccess_KeepsTheClientsSentinel(t *testing.T) {
	t.Parallel()
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, &fakeAccessClient{err: dashboard.ErrAccessUnavailable}, 4)

	_, err := source.ReadRepoAccess(t.Context(), "a", "b")

	assert.ErrorIs(t, err, dashboard.ErrAccessUnavailable)
}

func TestGenericSource_ReadRepoAccess_UnsupportedClient(t *testing.T) {
	t.Parallel()
	source := dashboard.NewGenericSource(dashboard.ForgeGitHub, &fakeForgeClient{}, 4)

	_, err := source.ReadRepoAccess(t.Context(), "a", "b")

	assert.ErrorIs(t, err, dashboard.ErrAccessUnavailable)
}
