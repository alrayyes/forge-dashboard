package dashboard_test

import (
	"context"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// slowForgeClient answers at once for every repository but the one named in
// hang, whose pull requests wait for the read to be cut.
type slowForgeClient struct {
	mu    sync.Mutex
	repos []string
	hang  string
	// alsoHang names more repositories that never finish.
	alsoHang map[string]bool
	number   int
	order    []string
	// hanging gets a value when the read of hang has begun.
	hanging chan struct{}
	// release ends a hang that ignores its context, when deaf is set.
	deaf    bool
	release chan struct{}
}

func newSlowForgeClient(repos ...string) *slowForgeClient {
	return &slowForgeClient{repos: repos, number: 1, hanging: make(chan struct{}, 8), release: make(chan struct{})}
}

func (c *slowForgeClient) set(hang string, number int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.hang, c.number, c.order = hang, number, nil
}

func (c *slowForgeClient) read() []string {
	c.mu.Lock()
	defer c.mu.Unlock()

	return slices.Clone(c.order)
}

func (c *slowForgeClient) ListRepos(context.Context) ([]dashboard.RepoRef, error) {
	refs := make([]dashboard.RepoRef, 0, len(c.repos))
	for _, name := range c.repos {
		refs = append(refs, dashboard.RepoRef{FullName: name, Owner: "o", Name: name})
	}

	return refs, nil
}

func (c *slowForgeClient) ListOpenPullRequests(ctx context.Context, _, _, repo string) ([]dashboard.PullRequest, error) {
	c.mu.Lock()
	c.order = append(c.order, repo)
	hang, deaf, number := c.hang, c.deaf, c.number
	also := c.alsoHang[repo]
	c.mu.Unlock()
	rows := []dashboard.PullRequest{{Forge: dashboard.ForgeForgejo, Repo: repo, Number: number}}
	if repo != hang && !also {
		return rows, nil
	}
	c.hanging <- struct{}{}
	if deaf {
		<-c.release

		return rows, nil
	}
	<-ctx.Done()

	// A client that swallows the failures of its follow-up calls answers a cut
	// read with thin rows and no error.
	return rows, nil
}

func (c *slowForgeClient) ListOpenIssues(context.Context, string, string, string) ([]dashboard.Issue, error) {
	return nil, nil
}

func (c *slowForgeClient) HasWebhook(ctx context.Context, _, _ string) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, fmt.Errorf("webhook check: %w", err)
	}

	return true, nil
}

// readBudget is a source's read timer, fired by hand.
type readBudget struct {
	mu   sync.Mutex
	fire func()
}

func (b *readBudget) after(_ time.Duration, f func()) func() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.fire = f

	return func() bool { return true }
}

func (b *readBudget) expire() {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.fire != nil {
		b.fire()
	}
}

// budgeted reads one repository at a time, so the order is the source's own.
func budgeted(client dashboard.ForgeClient) (*dashboard.GenericSource, *readBudget) {
	budget := &readBudget{}
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 1)
	source.SetReadBudget(time.Minute, budget.after)

	return source, budget
}

// cutShort runs read, and expires the budget once the hung repository is being
// read.
func cutShort(t *testing.T, client *slowForgeClient, budget *readBudget, read func()) {
	t.Helper()
	done := make(chan struct{})
	go func() {
		defer close(done)
		read()
	}()
	select {
	case <-client.hanging:
	case <-time.After(5 * time.Second):
		t.Fatal("the slow repository was never read")
	}
	budget.expire()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the read did not end with its budget")
	}
}

func numbersByRepo(prs []dashboard.PullRequest) map[string]int {
	out := map[string]int{}
	for _, pr := range prs {
		out[pr.Repo] = pr.Number
	}

	return out
}

func TestAggregator_ARepoTooSlowToReadKeepsItsRowsWhileTheOthersUpdate(t *testing.T) {
	t.Parallel()

	client := newSlowForgeClient("fast", "slow")
	source, budget := budgeted(client)
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())

	client.set("slow", 2)
	cutShort(t, client, budget, func() { agg.Refresh(t.Context()) })

	snap := agg.Get()
	assert.Equal(t, map[string]int{"fast": 2, "slow": 1}, numbersByRepo(snap.PullRequests))
	require.Len(t, snap.Forges, 1)
	assert.True(t, snap.Forges[0].Reachable)
	require.Len(t, snap.Repos, 2)
	for _, r := range snap.Repos {
		assert.Equal(t, r.FullName == "slow", r.FailingSince != nil, r.FullName)
		assert.True(t, r.HasWebhook, r.FullName)
	}
}

func TestGenericSource_Fetch_EndsAtItsBudgetWhenAClientIgnoresIt(t *testing.T) {
	t.Parallel()

	client := newSlowForgeClient("fast", "slow")
	client.deaf = true
	client.set("slow", 1)
	t.Cleanup(func() { close(client.release) })
	source, budget := budgeted(client)

	var result dashboard.Result
	cutShort(t, client, budget, func() { result = source.Fetch(t.Context()) })

	require.Len(t, result.FailedRepos, 1)
	assert.Equal(t, "slow", result.FailedRepos[0].FullName)
	assert.True(t, result.FailedRepos[0].PullRequests)
	assert.True(t, result.FailedRepos[0].Issues)
}

func TestGenericSource_Fetch_ReadsWhatACutReadNeverReachedFirst(t *testing.T) {
	t.Parallel()

	client := newSlowForgeClient("a", "b", "c", "d")
	client.set("b", 1)
	source, budget := budgeted(client)

	var result dashboard.Result
	cutShort(t, client, budget, func() { result = source.Fetch(t.Context()) })

	assert.Equal(t, []string{"a", "b"}, client.read())
	failed := make([]string, 0, len(result.FailedRepos))
	for _, f := range result.FailedRepos {
		failed = append(failed, f.FullName)
	}
	assert.Equal(t, []string{"b", "c", "d"}, failed)

	client.set("", 1)
	source.Fetch(t.Context())

	// Never started first, then the one cut midway, then the rest.
	assert.Equal(t, []string{"c", "d", "b", "a"}, client.read())
}

// restartedSource is a source whose GenericSource can be replaced, as a restart
// does, while the board keeps what it had.
type restartedSource struct{ *dashboard.GenericSource }

func TestAggregator_ACutReadAfterARestartKeepsTheWebhookState(t *testing.T) {
	t.Parallel()

	client := newSlowForgeClient("slow", "unreached")
	first, _ := budgeted(client)
	source := &restartedSource{first}
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())

	client.set("slow", 2)
	second, budget := budgeted(client)
	source.GenericSource = second
	cutShort(t, client, budget, func() { agg.Refresh(t.Context()) })

	repos := agg.Get().Repos
	require.Len(t, repos, 2)
	for _, r := range repos {
		assert.True(t, r.HasWebhook, r.FullName)
	}
}

func TestGenericSource_Fetch_SlowReposCannotStarveTheOthers(t *testing.T) {
	t.Parallel()

	client := newSlowForgeClient("slow1", "slow2", "x")
	client.alsoHang = map[string]bool{"slow1": true, "slow2": true}
	source, budget := budgeted(client)

	var read []string
	for range 3 {
		client.set("", 1)
		cutShort(t, client, budget, func() { source.Fetch(t.Context()) })
		read = append(read, client.read()...)
	}

	assert.Contains(t, read, "x")
}
