package dashboard_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	watchRepo = "demo-lab/infra"
	watchURL  = "https://forge.example.test/demo-lab/infra"
)

// accessSource is a Forgejo source whose one repository has whatever access
// and visibility the test sets, and which counts the reads it is asked for.
type accessSource struct {
	mu         sync.Mutex
	visibility dashboard.Visibility
	state      dashboard.AccessState
	err        error
	reads      int
}

func (s *accessSource) Forge() dashboard.Forge { return dashboard.ForgeForgejo }

func (s *accessSource) Fetch(context.Context) dashboard.Result {
	s.mu.Lock()
	defer s.mu.Unlock()

	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: watchRepo, URL: watchURL, Visibility: s.visibility}},
	}
}

func (s *accessSource) ReadAccess(context.Context, string, string) (dashboard.AccessState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reads++

	return s.state, s.err
}

func (s *accessSource) set(v dashboard.Visibility, st dashboard.AccessState, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.visibility, s.state, s.err = v, st, err
}

func (s *accessSource) readCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.reads
}

// memAccessStore is a real in-memory AccessWatchStore.
type memAccessStore struct {
	mu        sync.Mutex
	baselines map[string]dashboard.AccessBaseline
	changes   map[string]dashboard.AccessChange
}

func newMemAccessStore() *memAccessStore {
	return &memAccessStore{baselines: map[string]dashboard.AccessBaseline{}, changes: map[string]dashboard.AccessChange{}}
}

func (m *memAccessStore) AccessBaseline(_ context.Context, _ dashboard.Forge, repo string) (dashboard.AccessBaseline, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.baselines[repo]

	return b, ok, nil
}

func (m *memAccessStore) SaveAccessBaseline(_ context.Context, _ dashboard.Forge, repo string, b dashboard.AccessBaseline) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.baselines[repo] = b

	return nil
}

func (m *memAccessStore) RecordAccessChange(_ context.Context, c dashboard.AccessChange) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.changes[c.ID]; !ok {
		m.changes[c.ID] = c
	}

	return nil
}

func (m *memAccessStore) RemoveAccessChange(_ context.Context, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.changes, id)

	return nil
}

func (m *memAccessStore) listed() []dashboard.AccessChange {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []dashboard.AccessChange{}
	for _, c := range m.changes {
		out = append(out, c)
	}
	dashboard.SortAccessChanges(out)

	return out
}

type accessRig struct {
	src   *accessSource
	store *memAccessStore
	agg   *dashboard.Aggregator
	now   *time.Time
}

func newAccessRig(t *testing.T, visibility dashboard.Visibility, state dashboard.AccessState) *accessRig {
	t.Helper()
	now := time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)
	src := &accessSource{visibility: visibility, state: state}
	store := newMemAccessStore()
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithAccessWatch(store), dashboard.WithClock(func() time.Time { return now }))

	return &accessRig{src: src, store: store, agg: agg, now: &now}
}

// nextHour moves the clock past the hour between two reads and refreshes.
func (r *accessRig) nextHour(t *testing.T) {
	t.Helper()
	*r.now = r.now.Add(61 * time.Minute)
	r.agg.Refresh(t.Context())
}

func key(id, title string, write bool) dashboard.AccessKey {
	return dashboard.AccessKey{ID: id, Title: title, CanWrite: write}
}

func TestAccessWatch_TheFirstReadOfARepositoryRaisesNothing(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPublic, dashboard.AccessState{
		Keys: []dashboard.AccessKey{key("7", "build-server", true)}, Collaborators: []string{"demo-friend"},
	})

	rig.agg.Refresh(t.Context())

	assert.Empty(t, rig.store.listed())
	b, ok, _ := rig.store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, watchRepo)
	assert.True(t, ok, "the first read becomes the baseline")
	assert.Equal(t, []string{"7"}, b.Keys)
}

func TestAccessWatch_ANewDeployKeyNamesItsTitleAndWhetherItCanWrite(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPrivate, dashboard.AccessState{})
	rig.agg.Refresh(t.Context())
	rig.src.set(dashboard.VisibilityPrivate, dashboard.AccessState{Keys: []dashboard.AccessKey{key("7", "build-server", true)}}, nil)

	rig.nextHour(t)

	got := rig.store.listed()
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.AccessDeployKey, got[0].Kind)
	assert.Equal(t, "build-server", got[0].Subject)
	assert.True(t, got[0].CanWrite)
	assert.Equal(t, watchURL+"/settings/keys", got[0].URL)
	assert.Equal(t, dashboard.AccessChangeID(dashboard.ForgeForgejo, watchRepo, dashboard.AccessDeployKey, "7"), got[0].ID)
}

func TestAccessWatch_ANewCollaboratorNamesTheAccount(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPrivate, dashboard.AccessState{})
	rig.agg.Refresh(t.Context())
	rig.src.set(dashboard.VisibilityPrivate, dashboard.AccessState{Collaborators: []string{"demo-friend"}}, nil)

	rig.nextHour(t)

	got := rig.store.listed()
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.AccessCollaborator, got[0].Kind)
	assert.Equal(t, "demo-friend", got[0].Subject)
	assert.Equal(t, watchURL+"/settings/collaboration", got[0].URL)
}

func TestAccessWatch_ARepositoryGoingFromPrivateToPublicIsListed(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPrivate, dashboard.AccessState{})
	rig.agg.Refresh(t.Context())
	rig.src.set(dashboard.VisibilityPublic, dashboard.AccessState{}, nil)

	rig.nextHour(t)

	got := rig.store.listed()
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.AccessPublic, got[0].Kind)
	assert.Equal(t, watchURL+"/settings", got[0].URL)
}

func TestAccessWatch_ARepositoryMadePrivateAgainLeavesTheList(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPrivate, dashboard.AccessState{})
	rig.agg.Refresh(t.Context())
	rig.src.set(dashboard.VisibilityPublic, dashboard.AccessState{}, nil)
	rig.nextHour(t)
	rig.src.set(dashboard.VisibilityPrivate, dashboard.AccessState{}, nil)

	rig.nextHour(t)

	assert.Empty(t, rig.store.listed())
}

func TestAccessWatch_ARepositoryAlreadyPublicOnTheFirstReadRaisesNothing(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPublic, dashboard.AccessState{})

	rig.agg.Refresh(t.Context())
	rig.nextHour(t)

	assert.Empty(t, rig.store.listed())
}

func TestAccessWatch_AKeyOrCollaboratorTakenAwayLeavesTheList(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPrivate, dashboard.AccessState{})
	rig.agg.Refresh(t.Context())
	rig.src.set(dashboard.VisibilityPrivate, dashboard.AccessState{Keys: []dashboard.AccessKey{key("8", "k", false)}, Collaborators: []string{"a"}}, nil)
	rig.nextHour(t)
	require.Len(t, rig.store.listed(), 2)
	rig.src.set(dashboard.VisibilityPrivate, dashboard.AccessState{}, nil)

	rig.nextHour(t)

	assert.Empty(t, rig.store.listed())
}

func TestAccessWatch_ARefusedRepositoryDrawsNothingAndKeepsNoBaseline(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPrivate, dashboard.AccessState{})
	rig.src.set(dashboard.VisibilityPrivate, dashboard.AccessState{}, dashboard.ErrAccessRefused)

	rig.agg.Refresh(t.Context())

	assert.Empty(t, rig.store.listed())
	_, ok, _ := rig.store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, watchRepo)
	assert.False(t, ok)
}

func TestAccessWatch_AccessGrantedLaterIsReadAsAFirstReadNotAnAlert(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPrivate, dashboard.AccessState{})
	rig.src.set(dashboard.VisibilityPrivate, dashboard.AccessState{}, dashboard.ErrAccessRefused)
	rig.agg.Refresh(t.Context())
	rig.src.set(dashboard.VisibilityPrivate, dashboard.AccessState{Keys: []dashboard.AccessKey{key("9", "old", false)}}, nil)

	rig.nextHour(t)

	assert.Empty(t, rig.store.listed())
}

func TestAccessWatch_ReadsEachRepositoryAtMostOncePerHour(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPrivate, dashboard.AccessState{})

	rig.agg.Refresh(t.Context())
	*rig.now = rig.now.Add(59 * time.Minute)
	rig.agg.Refresh(t.Context())
	assert.Equal(t, 1, rig.src.readCount())

	rig.nextHour(t)
	assert.Equal(t, 2, rig.src.readCount())
}

func TestAccessWatch_AFailedReadChangesNothing(t *testing.T) {
	t.Parallel()
	rig := newAccessRig(t, dashboard.VisibilityPrivate, dashboard.AccessState{Keys: []dashboard.AccessKey{key("7", "k", false)}})
	rig.agg.Refresh(t.Context())
	rig.src.set(dashboard.VisibilityPrivate, dashboard.AccessState{}, context.DeadlineExceeded)

	rig.nextHour(t)

	b, _, _ := rig.store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, watchRepo)
	assert.Equal(t, []string{"7"}, b.Keys, "an error must not read as every key removed")
}
