package forgejo_test

import (
	"context"
	"net/http"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/alrayyes/forge-dashboard/internal/osv"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func advisoryFixture(t *testing.T) (*forgejo.Client, *fakeScanner, *lockfileServer) {
	t.Helper()
	scanner := &fakeScanner{summary: osv.Summary{Count: 3, Highest: "low"}}
	forge := &lockfileServer{files: map[string]string{"package-lock.json": lockJSON}}
	client := forge.start(t, scanner)
	_, err := forgejo.ReadMainBranchSettled(t.Context(), client, repoA)
	require.NoError(t, err)

	return client, scanner, forge
}

func (f *fakeScanner) set(count int, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.summary, f.err = osv.Summary{Count: count}, err
}

func readRow(t *testing.T, client *forgejo.Client) {
	t.Helper()
	row, err := client.ReadMainBranch(t.Context(), repoA)
	require.NoError(t, err)
	require.NotNil(t, row.Advisories)
}

func TestExpireCached_TheNextReadFetchesTheCurrentAdvisories(t *testing.T) {
	t.Parallel()
	client, scanner, _ := advisoryFixture(t)
	scanner.set(1, nil)

	client.ExpireCached([]string{"alrayyes/a"})
	readRow(t, client)
	got, ok := client.AwaitAdvisories(t.Context(), "alrayyes/a")

	require.True(t, ok)
	assert.Equal(t, 1, got.Count)
}

func TestExpireCached_ReadsTheLockfilesAgainAfterAFailedMatch(t *testing.T) {
	t.Parallel()
	client, scanner, forge := advisoryFixture(t)
	scanner.set(3, assert.AnError)
	client.ExpireCached([]string{"alrayyes/a"})
	readRow(t, client)
	forgejo.WaitForAdvisories(client)
	before := forge.requests.Load()

	client.ExpireCached([]string{"alrayyes/a"})
	readRow(t, client)
	forgejo.WaitForAdvisories(client)

	assert.Equal(t, before+2, forge.requests.Load(), "the tree and the lock file, not the packages kept for a retry")
}

func TestExpireCached_LeavesOtherReposAlone(t *testing.T) {
	t.Parallel()
	client, scanner, _ := advisoryFixture(t)

	client.ExpireCached([]string{"alrayyes/b"})
	readRow(t, client)
	forgejo.WaitForAdvisories(client)

	assert.Equal(t, 1, scanner.calls())
}

func TestExpireCached_AReadAlreadyRunningIsReadAgain(t *testing.T) {
	t.Parallel()
	scanner := newStepScanner(3, 1)
	client := (&lockfileServer{files: map[string]string{"package-lock.json": lockJSON}}).start(t, scanner)
	readRow(t, client)

	client.ExpireCached([]string{"alrayyes/a"})
	scanner.release(0)
	scanner.release(1)
	got, ok := client.AwaitAdvisories(t.Context(), "alrayyes/a")

	require.True(t, ok)
	assert.Equal(t, 1, got.Count, "the read that started before the click doesn't answer it")
}

func TestAwaitAdvisories_GivesUpWithTheFetch(t *testing.T) {
	t.Parallel()
	scanner := newStepScanner(3, 1)
	client := (&lockfileServer{files: map[string]string{"package-lock.json": lockJSON}}).start(t, scanner)
	scanner.release(0)
	_, err := forgejo.ReadMainBranchSettled(t.Context(), client, repoA)
	require.NoError(t, err)
	client.ExpireCached([]string{"alrayyes/a"})
	readRow(t, client)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	got, ok := client.AwaitAdvisories(ctx, "alrayyes/a")
	scanner.release(1)
	forgejo.WaitForAdvisories(client)

	require.True(t, ok)
	assert.Equal(t, 3, got.Count, "the last answer, not a wait past the fetch")
}

func TestExpireCached_TheNextReadAsksForTheUpToDateRuleAgain(t *testing.T) {
	t.Parallel()
	var reads atomic.Int32
	client := upToDateForge(t, true, http.StatusOK, []map[string]any{{"rule_name": "main", "block_on_outdated_branch": true}}, &reads)
	listOnly(t, client)

	client.ExpireCached(nil)
	listOnly(t, client)

	assert.Equal(t, int32(2), reads.Load())
}

func TestExpireCached_TheNextReadAsksForTheRequiredChecksAgain(t *testing.T) {
	t.Parallel()
	var reads atomic.Int32
	client := upToDateForge(t, true, http.StatusOK, []map[string]any{}, &reads)
	forgejo.RequiredContexts(t.Context(), client, "alrayyes", "a", "main")

	client.ExpireCached(nil)
	forgejo.RequiredContexts(t.Context(), client, "alrayyes", "a", "main")

	assert.Equal(t, int32(2), reads.Load())
}

// dropWhen makes a request fail without an answer while fail is set, as a
// timeout does.
func dropWhen(fail *atomic.Bool) func(*http.Request) {
	return func(*http.Request) {
		if fail.Load() {
			panic(http.ErrAbortHandler)
		}
	}
}

func TestExpireCached_AFailedRereadKeepsTheUpToDateRule(t *testing.T) {
	t.Parallel()
	var reads atomic.Int32
	var fail atomic.Bool
	rules := []map[string]any{{"rule_name": "main", "block_on_outdated_branch": true}}
	client := upToDateForgeWith(t, true, http.StatusOK, rules, &reads, dropWhen(&fail))
	listOnly(t, client)
	fail.Store(true)

	client.ExpireCached(nil)
	got := listOnly(t, client)

	require.NotNil(t, got.BaseRequiresUpToDate)
	assert.True(t, *got.BaseRequiresUpToDate)
}

func TestExpireCached_AFailedRereadKeepsTheRequiredChecks(t *testing.T) {
	t.Parallel()
	var reads atomic.Int32
	var fail atomic.Bool
	rules := []map[string]any{{"rule_name": "main", "enable_status_check": true, "status_check_contexts": []string{"ci"}}}
	client := upToDateForgeWith(t, true, http.StatusOK, rules, &reads, dropWhen(&fail))
	require.Equal(t, []string{"ci"}, forgejo.RequiredContexts(t.Context(), client, "alrayyes", "a", "main"))
	fail.Store(true)

	client.ExpireCached(nil)
	got := forgejo.RequiredContexts(t.Context(), client, "alrayyes", "a", "main")

	assert.Equal(t, []string{"ci"}, got)
}

var _ interface {
	ExpireCached(repos []string)
	AwaitAdvisories(ctx context.Context, repo string) (*dashboard.Advisories, bool)
} = (*forgejo.Client)(nil)
