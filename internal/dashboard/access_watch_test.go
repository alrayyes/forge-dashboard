package dashboard_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// accessSource is a Forgejo source whose one repository can change visibility,
// keys and collaborators between reads.
type accessSource struct {
	forge dashboard.Forge
	mu    sync.Mutex
	vis   dashboard.Visibility
	read  dashboard.RepoAccess
	err   error
	reads int

	down  bool          // the forge answers its fetch as unreachable
	block chan struct{} // when set, a read waits for it to close
}

func (s *accessSource) Forge() dashboard.Forge { return s.forge }

func (s *accessSource) Fetch(context.Context) dashboard.Result {
	s.mu.Lock()
	defer s.mu.Unlock()

	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: s.forge, Reachable: !s.down},
		Repos:  []dashboard.Repo{{Forge: s.forge, FullName: "o/r", URL: "https://git.example/o/r", Visibility: s.vis}},
	}
}

func (s *accessSource) ReadRepoAccess(_ context.Context, owner, name string) (dashboard.RepoAccess, error) {
	s.mu.Lock()
	s.reads++
	block := s.block
	s.mu.Unlock()
	if block != nil {
		<-block
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if owner != "o" || name != "r" {
		return dashboard.RepoAccess{}, errors.New("asked for the wrong repository")
	}

	return s.read, s.err
}

func (s *accessSource) set(vis dashboard.Visibility, access dashboard.RepoAccess, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.vis, s.read, s.err = vis, access, err
}

func (s *accessSource) readCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.reads
}

type memAccessWatch struct {
	mu        sync.Mutex
	baselines map[string]dashboard.AccessBaseline
	saves     int
	recorded  []dashboard.AccessChange
	removed   []string
	failRead  error
}

func (m *memAccessWatch) AccessBaseline(_ context.Context, forge dashboard.Forge, repo string) (dashboard.AccessBaseline, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.baselines[string(forge)+"/"+repo]

	return b, ok, m.failRead
}

func (m *memAccessWatch) SaveAccessBaseline(_ context.Context, forge dashboard.Forge, repo string, b dashboard.AccessBaseline) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.baselines == nil {
		m.baselines = map[string]dashboard.AccessBaseline{}
	}
	m.baselines[string(forge)+"/"+repo] = b
	m.saves++

	return nil
}

func (m *memAccessWatch) RecordAccessChange(_ context.Context, c dashboard.AccessChange) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.recorded = append(m.recorded, c)

	return nil
}

func (m *memAccessWatch) RemoveAccessChange(_ context.Context, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.removed = append(m.removed, id)

	return nil
}

func (m *memAccessWatch) changes() []dashboard.AccessChange {
	m.mu.Lock()
	defer m.mu.Unlock()

	return append([]dashboard.AccessChange(nil), m.recorded...)
}

var accessNow = time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)

// watched builds an aggregator over src and runs the first read, which only
// sets the baseline.
func watched(t *testing.T, src dashboard.Source, store *memAccessWatch, clock *time.Time) *dashboard.Aggregator {
	t.Helper()
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithAccessWatch(store), dashboard.WithClock(func() time.Time { return *clock }))
	agg.Refresh(t.Context())
	agg.WaitAccessWatch()

	return agg
}

// laterRead moves the clock past the hourly gap and reads again.
func laterRead(t *testing.T, agg *dashboard.Aggregator, clock *time.Time) {
	t.Helper()
	*clock = clock.Add(61 * time.Minute)
	agg.Refresh(t.Context())
	agg.WaitAccessWatch()
}

func TestAccessWatch_TheFirstReadOfARepositoryRaisesNothing(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPublic, read: dashboard.RepoAccess{
		Keys:          []dashboard.AccessKey{{ID: "1", Title: "ci", CanWrite: true}},
		Collaborators: []string{"alice"},
	}}
	store := &memAccessWatch{}
	clock := accessNow

	watched(t, src, store, &clock)

	assert.Empty(t, store.changes())
	assert.Equal(t, 1, store.saves, "the baseline is kept for the next read")
	assert.Equal(t, dashboard.AccessBaseline{
		Visibility: dashboard.VisibilityPublic, KeyIDs: []string{"1"}, Collaborators: []string{"alice"},
	}, store.baselines["forgejo/o/r"])
}

func TestAccessWatch_ANewDeployKeyRaisesALineWithItsTitleAndWriteFlag(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate, read: dashboard.RepoAccess{
		Keys: []dashboard.AccessKey{{ID: "1", Title: "old"}},
	}}
	store := &memAccessWatch{}
	clock := accessNow
	agg := watched(t, src, store, &clock)

	src.set(dashboard.VisibilityPrivate, dashboard.RepoAccess{
		Keys: []dashboard.AccessKey{{ID: "1", Title: "old"}, {ID: "2", Title: "deploy", CanWrite: true}},
	}, nil)
	laterRead(t, agg, &clock)

	require.Len(t, store.changes(), 1)
	got := store.changes()[0]
	assert.Equal(t, dashboard.AccessChange{
		ID:    dashboard.AccessChangeID(dashboard.ForgeForgejo, "o/r", dashboard.AccessDeployKey, "2"),
		Forge: dashboard.ForgeForgejo, Repo: "o/r", Kind: dashboard.AccessDeployKey,
		Subject: "deploy", CanWrite: true, At: clock, URL: "https://git.example/o/r/settings/keys",
	}, got)

	laterRead(t, agg, &clock)
	assert.Len(t, store.changes(), 1, "the same key isn't reported twice")
}

func TestAccessWatch_ANewCollaboratorRaisesALineWithTheAccount(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate, read: dashboard.RepoAccess{Collaborators: []string{"alice"}}}
	store := &memAccessWatch{}
	clock := accessNow
	agg := watched(t, src, store, &clock)

	src.set(dashboard.VisibilityPrivate, dashboard.RepoAccess{Collaborators: []string{"alice", "mallory"}}, nil)
	laterRead(t, agg, &clock)

	require.Len(t, store.changes(), 1)
	assert.Equal(t, dashboard.AccessChange{
		ID:    dashboard.AccessChangeID(dashboard.ForgeForgejo, "o/r", dashboard.AccessCollaborator, "mallory"),
		Forge: dashboard.ForgeForgejo, Repo: "o/r", Kind: dashboard.AccessCollaborator,
		Subject: "mallory", At: clock, URL: "https://git.example/o/r/settings/collaboration",
	}, store.changes()[0])
}

func TestAccessWatch_APrivateRepositoryMadePublicRaisesALine(t *testing.T) {
	t.Parallel()
	for _, before := range []dashboard.Visibility{dashboard.VisibilityPrivate, dashboard.VisibilityInternal} {
		t.Run(string(before), func(t *testing.T) {
			t.Parallel()
			src := &accessSource{forge: dashboard.ForgeForgejo, vis: before}
			store := &memAccessWatch{}
			clock := accessNow
			agg := watched(t, src, store, &clock)

			src.set(dashboard.VisibilityPublic, dashboard.RepoAccess{}, nil)
			laterRead(t, agg, &clock)

			require.Len(t, store.changes(), 1)
			assert.Equal(t, dashboard.AccessChange{
				ID:    dashboard.AccessChangeID(dashboard.ForgeForgejo, "o/r", dashboard.AccessPublic, ""),
				Forge: dashboard.ForgeForgejo, Repo: "o/r", Kind: dashboard.AccessPublic,
				At: clock, URL: "https://git.example/o/r/settings",
			}, store.changes()[0])
		})
	}
}

func TestAccessWatch_ARepositoryAlreadyPublicOrOfUnknownVisibilityRaisesNothing(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ before, after dashboard.Visibility }{
		"public stays public":      {dashboard.VisibilityPublic, dashboard.VisibilityPublic},
		"unknown becomes public":   {"", dashboard.VisibilityPublic},
		"public becomes unknown":   {dashboard.VisibilityPublic, ""},
		"public becomes private":   {dashboard.VisibilityPublic, dashboard.VisibilityPrivate},
		"private becomes internal": {dashboard.VisibilityPrivate, dashboard.VisibilityInternal},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := &accessSource{forge: dashboard.ForgeForgejo, vis: tc.before}
			store := &memAccessWatch{}
			clock := accessNow
			agg := watched(t, src, store, &clock)

			src.set(tc.after, dashboard.RepoAccess{}, nil)
			laterRead(t, agg, &clock)

			assert.Empty(t, store.changes())
		})
	}
}

func TestAccessWatch_ARemovedKeyCollaboratorOrPublicityClearsItsLine(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPublic, read: dashboard.RepoAccess{
		Keys: []dashboard.AccessKey{{ID: "2", Title: "deploy"}}, Collaborators: []string{"mallory"},
	}}
	store := &memAccessWatch{}
	clock := accessNow
	agg := watched(t, src, store, &clock)

	src.set(dashboard.VisibilityPrivate, dashboard.RepoAccess{}, nil)
	laterRead(t, agg, &clock)

	assert.ElementsMatch(t, []string{
		dashboard.AccessChangeID(dashboard.ForgeForgejo, "o/r", dashboard.AccessDeployKey, "2"),
		dashboard.AccessChangeID(dashboard.ForgeForgejo, "o/r", dashboard.AccessCollaborator, "mallory"),
		dashboard.AccessChangeID(dashboard.ForgeForgejo, "o/r", dashboard.AccessPublic, ""),
	}, store.removed)
}

func TestAccessWatch_ARefusedReadDrawsNothingAndKeepsTheBaseline(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate}
	store := &memAccessWatch{}
	clock := accessNow
	agg := watched(t, src, store, &clock)
	saves := store.saves

	src.set(dashboard.VisibilityPublic, dashboard.RepoAccess{}, dashboard.ErrAccessUnavailable)
	laterRead(t, agg, &clock)

	assert.Empty(t, store.changes())
	assert.Equal(t, saves, store.saves)
	assert.Equal(t, dashboard.VisibilityPrivate, store.baselines["forgejo/o/r"].Visibility)
}

func TestAccessWatch_ARefusedFirstReadStaysSilentAndLaterSetsTheBaseline(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate, err: dashboard.ErrAccessUnavailable}
	store := &memAccessWatch{}
	clock := accessNow
	agg := watched(t, src, store, &clock)
	assert.Zero(t, store.saves)

	src.set(dashboard.VisibilityPrivate, dashboard.RepoAccess{Collaborators: []string{"alice"}}, nil)
	laterRead(t, agg, &clock)

	assert.Empty(t, store.changes(), "what was there when the read first worked is the baseline")
	assert.Equal(t, 1, store.saves)
}

func TestAccessWatch_AFailedReadOrStoreLeavesTheRefreshAndTheBaselineAlone(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate}
	store := &memAccessWatch{}
	clock := accessNow
	agg := watched(t, src, store, &clock)
	saves := store.saves

	src.set(dashboard.VisibilityPublic, dashboard.RepoAccess{}, errors.New("boom"))
	laterRead(t, agg, &clock)
	assert.Empty(t, store.changes())
	assert.Equal(t, saves, store.saves)

	src.set(dashboard.VisibilityPublic, dashboard.RepoAccess{}, nil)
	store.failRead = errors.New("database is locked")
	laterRead(t, agg, &clock)
	assert.Empty(t, store.changes())
	assert.Len(t, agg.Get().Repos, 1)
}

func TestAccessWatch_ReadsAtMostOncePerHour(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate}
	store := &memAccessWatch{}
	clock := accessNow
	agg := watched(t, src, store, &clock)
	assert.Equal(t, 1, src.readCount())

	clock = clock.Add(59 * time.Minute)
	agg.Refresh(t.Context())
	agg.WaitAccessWatch()
	assert.Equal(t, 1, src.readCount())

	clock = clock.Add(2 * time.Minute)
	agg.Refresh(t.Context())
	agg.WaitAccessWatch()
	assert.Equal(t, 2, src.readCount())
}

func TestAccessWatch_OnlyForgejoIsPolled(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeGitHub, vis: dashboard.VisibilityPrivate}
	store := &memAccessWatch{}
	clock := accessNow

	watched(t, src, store, &clock)

	assert.Zero(t, src.readCount(), "GitHub sends events instead")
	assert.Zero(t, store.saves)
}

func TestAccessWatch_AForgeThatIsNotServingIsNotRead(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate, down: true}
	store := &memAccessWatch{}
	clock := accessNow

	watched(t, src, store, &clock)

	assert.Zero(t, src.readCount(), "a forge that can't answer is left alone")
	assert.Zero(t, store.saves)
}

func TestAccessWatch_APassStillRunningIsNotStartedAgain(t *testing.T) {
	t.Parallel()
	src := &accessSource{forge: dashboard.ForgeForgejo, vis: dashboard.VisibilityPrivate, block: make(chan struct{})}
	store := &memAccessWatch{}
	clock := accessNow
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithAccessWatch(store), dashboard.WithClock(func() time.Time { return clock }))
	agg.Refresh(t.Context())
	require.Eventually(t, func() bool { return src.readCount() == 1 }, 5*time.Second, 5*time.Millisecond)

	clock = clock.Add(2 * time.Hour)
	agg.Refresh(t.Context())
	assert.Equal(t, 1, src.readCount(), "one pass at a time, even once the hour is up")

	close(src.block)
	agg.WaitAccessWatch()
	assert.Equal(t, 1, src.readCount())
}
