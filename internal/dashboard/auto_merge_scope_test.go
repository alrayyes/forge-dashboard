package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// scopedHostSource is a self-hosted forge's source that names its instance.
type scopedHostSource struct{ instance string }

func (s scopedHostSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true}}
}
func (scopedHostSource) Forge() dashboard.Forge { return dashboard.ForgeForgejo }
func (s scopedHostSource) Instance() string     { return s.instance }

type scopingStore struct {
	dashboard.AutoMergeStore
	scopedTo chan map[string]string
}

func (s *scopingStore) AutoMergeScopedTo(instances map[string]string) dashboard.AutoMergeStore {
	s.scopedTo <- instances

	return s.AutoMergeStore
}

type noIntents struct{ dashboard.AutoMergeStore }

func (noIntents) AutoMergeIntents(context.Context) (map[string]struct{}, error) { return nil, nil }

func TestService_AutoMerge_IsScopedToTheInstanceTheSourcesTalkTo(t *testing.T) {
	t.Parallel()

	store := &scopingStore{AutoMergeStore: noIntents{}, scopedTo: make(chan map[string]string, 1)}
	service := dashboard.NewService(time.Hour)
	t.Cleanup(service.Stop)
	service.SetAutoMergeStore(store)

	service.Ensure(t.Context(), []dashboard.Source{scopedHostSource{instance: "https://git.example.com"}})

	require.Len(t, store.scopedTo, 1)
	assert.Equal(t, map[string]string{"forgejo": "https://git.example.com"}, <-store.scopedTo)
}

type emptyQueue struct{ dashboard.QueuedActionStore }

func (emptyQueue) QueuedActions(context.Context) ([]dashboard.QueuedAction, error) { return nil, nil }

type scopingQueue struct {
	dashboard.QueuedActionStore
	scopedTo chan map[string]string
}

func (s *scopingQueue) QueuedActionsScopedTo(instances map[string]string) dashboard.QueuedActionStore {
	s.scopedTo <- instances

	return s.QueuedActionStore
}

func TestService_QueuedActions_AreScopedToTheInstanceTheSourcesTalkTo(t *testing.T) {
	t.Parallel()

	store := &scopingQueue{QueuedActionStore: emptyQueue{}, scopedTo: make(chan map[string]string, 1)}
	service := dashboard.NewService(time.Hour)
	t.Cleanup(service.Stop)
	service.SetQueuedActionStore(store)

	service.Ensure(t.Context(), []dashboard.Source{scopedHostSource{instance: "https://git.example.com"}})

	require.Len(t, store.scopedTo, 1)
	assert.Equal(t, map[string]string{"forgejo": "https://git.example.com"}, <-store.scopedTo)
}

// emptyLister answers every call of the interface with nothing, since the
// aggregator the service starts calls them from its own goroutine.
type emptyLister struct{}

func (emptyLister) AutoUpdateBranchSetting(context.Context) (dashboard.RepoSetting, error) {
	return dashboard.RepoSetting{}, nil
}

func (emptyLister) PullRequestAutoUpdates(context.Context) (map[string]bool, error) { return nil, nil }
func (emptyLister) ForgetPullRequestAutoUpdates(context.Context, []string) error    { return nil }
func (emptyLister) RenovateRebaseLabel(context.Context) (string, error)             { return "", nil }

func (emptyLister) RenovateAuthors(context.Context) ([]string, error) { return nil, nil }

type scopingLister struct {
	dashboard.AutoUpdateBranchLister
	scopedTo chan map[string]string
}

func (s *scopingLister) AutoUpdateBranchScopedTo(instances map[string]string) dashboard.AutoUpdateBranchLister {
	s.scopedTo <- instances

	return s.AutoUpdateBranchLister
}

func TestService_AutoUpdateBranch_IsScopedToTheInstanceTheSourcesTalkTo(t *testing.T) {
	t.Parallel()

	lister := &scopingLister{AutoUpdateBranchLister: emptyLister{}, scopedTo: make(chan map[string]string, 1)}
	service := dashboard.NewService(time.Hour)
	t.Cleanup(service.Stop)
	service.SetAutoUpdateBranchLister(lister)

	service.Ensure(t.Context(), []dashboard.Source{scopedHostSource{instance: "https://git.example.com"}})

	require.Len(t, lister.scopedTo, 1)
	assert.Equal(t, map[string]string{"forgejo": "https://git.example.com"}, <-lister.scopedTo)
}
