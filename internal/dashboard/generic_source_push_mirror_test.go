package dashboard_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A Forgejo Source is a GenericSource, so reading and syncing push mirrors has
// to be forwarded to the client or every Forgejo repository would say it can't.
var (
	_ dashboard.PushMirrorReader = (*dashboard.GenericSource)(nil)
	_ dashboard.PushMirrorSyncer = (*dashboard.GenericSource)(nil)
)

type fakeMirrorClient struct {
	fakeForgeClient
	states  []dashboard.PushMirrorState
	err     error
	synced  []string
	syncErr error
}

func (f *fakeMirrorClient) ReadPushMirrors(context.Context, string, string) ([]dashboard.PushMirrorState, error) {
	return f.states, f.err
}

func (f *fakeMirrorClient) SyncPushMirrors(_ context.Context, owner, name string) error {
	f.synced = append(f.synced, owner+"/"+name)

	return f.syncErr
}

func TestGenericSource_ReadPushMirrors_DelegatesToClient(t *testing.T) {
	t.Parallel()

	client := &fakeMirrorClient{states: []dashboard.PushMirrorState{{Name: "m1", Host: "mirror.example.net"}}}
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 4)

	got, err := source.ReadPushMirrors(t.Context(), "demo-lab", "infra")

	require.NoError(t, err)
	assert.Equal(t, client.states, got)
}

func TestGenericSource_ReadPushMirrors_KeepsTheClientsSentinel(t *testing.T) {
	t.Parallel()

	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, &fakeMirrorClient{err: dashboard.ErrMirrorsUnavailable}, 4)

	_, err := source.ReadPushMirrors(t.Context(), "a", "b")

	assert.ErrorIs(t, err, dashboard.ErrMirrorsUnavailable)
}

func TestGenericSource_ReadPushMirrors_UnsupportedClient(t *testing.T) {
	t.Parallel()

	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, &fakeForgeClient{}, 4)

	_, err := source.ReadPushMirrors(t.Context(), "a", "b")

	assert.ErrorIs(t, err, dashboard.ErrMirrorsUnavailable)
}

func TestGenericSource_SyncPushMirrors_DelegatesToClient(t *testing.T) {
	t.Parallel()

	client := &fakeMirrorClient{}
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 4)

	require.NoError(t, source.SyncPushMirrors(t.Context(), "demo-lab", "infra"))
	assert.Equal(t, []string{"demo-lab/infra"}, client.synced)
}

func TestGenericSource_SyncPushMirrors_UnsupportedClient(t *testing.T) {
	t.Parallel()

	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, &fakeForgeClient{}, 4)

	err := source.SyncPushMirrors(t.Context(), "a", "b")

	assert.Error(t, err)
}
