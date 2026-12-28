package dashboard

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// heldAccessSource has several repositories, and holds its first access read
// until released.
type heldAccessSource struct {
	mu      sync.Mutex
	reads   int
	entered chan context.Context
	release chan struct{}
}

func (s *heldAccessSource) Forge() Forge { return ForgeForgejo }

func (s *heldAccessSource) Fetch(context.Context) Result {
	return Result{
		Health: ForgeHealth{Forge: ForgeForgejo, Reachable: true},
		Repos: []Repo{
			{Forge: ForgeForgejo, FullName: "o/a"},
			{Forge: ForgeForgejo, FullName: "o/b"},
			{Forge: ForgeForgejo, FullName: "o/c"},
		},
	}
}

func (s *heldAccessSource) ReadRepoAccess(ctx context.Context, _, _ string) (RepoAccess, error) {
	s.mu.Lock()
	s.reads++
	first := s.reads == 1
	s.mu.Unlock()
	if first {
		s.entered <- ctx
		<-s.release
	}

	return RepoAccess{}, nil
}

type countingAccessStore struct {
	mu     sync.Mutex
	writes int
}

func (c *countingAccessStore) AccessBaseline(context.Context, Forge, string) (AccessBaseline, bool, error) {
	return AccessBaseline{KeyIDs: []string{"gone"}}, true, nil
}

func (c *countingAccessStore) wrote() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.writes++

	return nil
}

func (c *countingAccessStore) SaveAccessBaseline(context.Context, Forge, string, AccessBaseline) error {
	return c.wrote()
}

func (c *countingAccessStore) RecordAccessChange(context.Context, AccessChange) error {
	return c.wrote()
}

func (c *countingAccessStore) RemoveAccessChange(context.Context, string) error { return c.wrote() }

func TestService_ReplacingTheSourcesStopsTheAccessPass(t *testing.T) {
	t.Parallel()
	src := &heldAccessSource{entered: make(chan context.Context, 1), release: make(chan struct{})}
	store := &countingAccessStore{}
	s := NewService(time.Hour)
	s.SetAccessWatch(store)
	t.Cleanup(s.Stop)
	s.Ensure(t.Context(), []Source{src})
	read := <-src.entered
	s.mu.Lock()
	old := s.current.agg
	s.mu.Unlock()

	s.Ensure(t.Context(), nil)

	assert.Eventually(t, func() bool { return read.Err() != nil }, 5*time.Second, time.Millisecond)
	close(src.release)
	old.WaitAccessWatch()
	src.mu.Lock()
	defer src.mu.Unlock()
	assert.Equal(t, 1, src.reads)
	store.mu.Lock()
	defer store.mu.Unlock()
	require.Zero(t, store.writes)
}

func TestService_HoldAccessWatch_StoresNothingUntilReleasedThenReadsAgain(t *testing.T) {
	t.Parallel()
	src := &heldAccessSource{entered: make(chan context.Context, 1), release: make(chan struct{})}
	store := &countingAccessStore{}
	s := NewService(time.Hour)
	s.SetAccessWatch(store)
	t.Cleanup(s.Stop)
	s.Ensure(t.Context(), []Source{src})
	<-src.entered
	s.mu.Lock()
	agg := s.current.agg
	s.mu.Unlock()

	release := s.HoldAccessWatch()
	close(src.release)
	agg.WaitAccessWatch()
	s.ReadAccess(t.Context())
	agg.WaitAccessWatch()
	store.mu.Lock()
	held := store.writes
	store.mu.Unlock()
	release()
	s.ReadAccess(t.Context())
	agg.WaitAccessWatch()

	assert.Zero(t, held)
	store.mu.Lock()
	defer store.mu.Unlock()
	assert.Positive(t, store.writes, "the pass cut short is due again at once")
}
