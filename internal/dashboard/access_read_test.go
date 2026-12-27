package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Scheduled refreshes rest while no page is open, so the notification watch
// asks for the access read itself.
func TestAccessWatch_ReadAccessReadsWithoutARefresh(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate}
	store := &memAccessWatch{}
	clock := accessNow
	agg := watched(t, src, store, &clock)

	src.set(dashboard.VisibilityPrivate, dashboard.RepoAccess{Collaborators: []string{"mallory"}}, nil)
	clock = clock.Add(61 * time.Minute)
	agg.ReadAccess(t.Context())
	agg.WaitAccessWatch()

	require.Len(t, store.changes(), 1)
	assert.Equal(t, dashboard.AccessCollaborator, store.changes()[0].Kind)
}

// The board's snapshot is as old as the last refresh, so the access read says
// for itself whether a repository is public now.
func TestAccessWatch_TheReadsVisibilityBeatsAnOlderSnapshot(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate}
	store := &memAccessWatch{}
	clock := accessNow
	agg := watched(t, src, store, &clock)

	src.set(dashboard.VisibilityPrivate, dashboard.RepoAccess{Visibility: dashboard.VisibilityPublic}, nil)
	clock = clock.Add(61 * time.Minute)
	agg.ReadAccess(t.Context())
	agg.WaitAccessWatch()

	require.Len(t, store.changes(), 1)
	assert.Equal(t, dashboard.AccessPublic, store.changes()[0].Kind)
}
