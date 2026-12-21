package api_test

import (
	"bufio"
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// gatedChecksSource is the kept-checks source whose reads wait for the test to
// open gate, so a test can look at what the page has while the read is out.
// Its list carries the required flag a delivery cannot.
type gatedChecksSource struct {
	keptChecksSource

	gate chan struct{}
}

func (s *gatedChecksSource) ListChecks(ctx context.Context, owner, repo string, number int) ([]dashboard.Check, error) {
	checks, err := s.keptChecksSource.ListChecks(ctx, owner, repo, number)
	if s.gate != nil {
		<-s.gate
	}
	required := true
	for i := range checks {
		checks[i].Required = &required
	}

	return checks, err
}

func openGatedKeptStream(t *testing.T, source *gatedChecksSource) *keptStream {
	t.Helper()
	srvURL, cookie, svc := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Millisecond, f).Stop
	})
	require.Eventually(t, func() bool { return len(svc.Get().PullRequests) == 1 }, 2*time.Second, 5*time.Millisecond)
	f := &keptChecksFixture{srvURL: srvURL, cookie: cookie, source: &source.keptChecksSource, svc: svc, t: t}
	req, err := http.NewRequest(http.MethodGet, srvURL+"/api/v1/dashboard/stream?sid="+keptStreamID, nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })
	require.Equal(t, http.StatusOK, resp.StatusCode)
	events := make(chan sseEvent, 16)
	go readNamedEvents(bufio.NewReader(resp.Body), events)

	return &keptStream{keptChecksFixture: f, events: events}
}

// failedPRFact is a delivery that said the pull request head's test job failed.
func failedPRFact(head string) dashboard.CheckFact {
	return dashboard.CheckFact{
		Forge: dashboard.ForgeGitHub, Repo: keptChecksRepo, Commit: head, Source: "workflow", Name: "test",
		RunID: 11, Attempt: 1, JobID: 21, URL: "https://github.com/" + keptChecksRepo + "/actions/runs/11/job/21",
		Status: dashboard.CheckStatusCompleted, Conclusion: dashboard.CheckConclusionFailure,
	}
}

func TestCheckStream_AColdPullRequestShowsTheHeldFactsAtOnceAndTheReadCompletesThem(t *testing.T) {
	t.Parallel()
	source := &gatedChecksSource{gate: make(chan struct{})}
	s := openGatedKeptStream(t, source)
	s.svc.RecordCheckFacts([]dashboard.CheckFact{failedPRFact(keptChecksHead)})

	partial := s.watch(t, watchKeptPR)

	require.Len(t, partial, 1, "the list from facts arrives while the read is still held")
	assert.Equal(t, true, partial[0]["partial"])
	assert.Equal(t, true, partial[0]["final"])
	assert.Equal(t, "pull_request", partial[0]["kind"])
	got := partial[0]["checks"].([]any)[0].(map[string]any)
	assert.Equal(t, "test", got["name"])
	assert.Equal(t, "failure", got["conclusion"])
	assert.NotContains(t, got, "required", "a delivery cannot say what protection requires")
	close(source.gate)
	complete := (&checkFeed{events: s.events}).nextListing(t)
	for _, ev := range complete {
		assert.NotContains(t, ev, "partial", "the read's listing is the whole one")
	}
	assert.Equal(t, true, complete[0]["checks"].([]any)[0].(map[string]any)["required"], "the read brings what facts lack")
	assert.EqualValues(t, 1, source.listed.Load(), "the read still ran")
}

func TestCheckStream_AColdPullRequestWithNoFactsHasNoPartialListing(t *testing.T) {
	t.Parallel()
	s := openGatedKeptStream(t, &gatedChecksSource{})

	events := s.watch(t, watchKeptPR)

	for _, ev := range events {
		assert.NotContains(t, ev, "partial")
	}
}

func TestCheckStream_AFactForAnotherCommitIsNoPartialListingForThePullRequest(t *testing.T) {
	t.Parallel()
	s := openGatedKeptStream(t, &gatedChecksSource{})
	s.svc.RecordCheckFacts([]dashboard.CheckFact{failedPRFact("0ldc0mm1t")})

	events := s.watch(t, watchKeptPR)

	for _, ev := range events {
		assert.NotContains(t, ev, "partial")
	}
}

func TestCheckStream_APullRequestWithAGoodKeptCopyIsTheWholeListNotAPartialOne(t *testing.T) {
	t.Parallel()
	s := openGatedKeptStream(t, &gatedChecksSource{})
	s.get(false)
	s.svc.RecordCheckFacts([]dashboard.CheckFact{failedPRFact(keptChecksHead)})

	events := s.watch(t, watchKeptPR)

	for _, ev := range events {
		assert.NotContains(t, ev, "partial")
	}
	assert.EqualValues(t, 1, s.source.listed.Load(), "a good kept copy still opens with no read")
}

func TestCheckStream_ARefreshOfAPullRequestIsNeverPartial(t *testing.T) {
	t.Parallel()
	s := openGatedKeptStream(t, &gatedChecksSource{})
	s.svc.RecordCheckFacts([]dashboard.CheckFact{failedPRFact(keptChecksHead)})

	events := s.watch(t, strings.Replace(watchKeptPR, `"subjects"`, `"refresh":true,"subjects"`, 1))

	for _, ev := range events {
		assert.NotContains(t, ev, "partial")
	}
}
