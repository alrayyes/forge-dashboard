package forgejo_test

import (
	"net/http"
	"strconv"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func manyJobs(n int, failed ...int) []map[string]any {
	isFailed := map[int]bool{}
	for _, id := range failed {
		isFailed[id] = true
	}
	out := make([]map[string]any, 0, n)
	for id := 1; id <= n; id++ {
		status := "success"
		if isFailed[id] {
			status = "failure"
		}
		out = append(out, job(id, status))
	}

	return out
}

// manyJobsServer is a run 42 of n jobs, failed ones as given, listed the way
// mode says, on a Forgejo whose run has the status it is given.
func manyJobsServer(status string, n int, mode jobListing, failed ...int) *rerunServer {
	s := &rerunServer{runs: []map[string]any{{"id": 42, "status": status}}}
	s.jobs = map[int][]map[string]any{42: manyJobs(n, failed...)}
	s.listAs = map[int]jobListing{42: mode}

	return s
}

// Forgejo's job route declares no page or limit, so an instance may send every
// job at once as a bare array. A run of more than a page is then whole, and only
// its failed jobs go again.
func TestRerunFailedChecks_AnInstanceThatSendsEveryJobAtOnce_IsReadWhole(t *testing.T) {
	t.Parallel()
	for name, n := range map[string]int{"one past a page": 51, "many pages": 120, "past the page cap": 1500} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := manyJobsServer("failure", n, listBareAll, 3, n)

			require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

			assert.Equal(t, []string{"3", strconv.Itoa(n)}, s.rerunsSeen())
			assert.Empty(t, s.wholeRunRerunsSeen())
		})
	}
}

// A page that repeats can't prove the list whole, whatever its size. With a
// failed run the whole run goes again, and the answer is a success.
func TestRerunFailedChecks_AnInstanceThatRepeatsPageOne_RerunsTheRunAsAWhole(t *testing.T) {
	t.Parallel()
	s := manyJobsServer("failure", 120, listBareRepeatsPage, 3)

	require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, []string{"42"}, s.wholeRunRerunsSeen())
	assert.Empty(t, s.rerunsSeen(), "no single job is asked for on a list that is cut")
}

// Exactly a page that repeats is not more than a page: it might be the whole
// run or its first page, so it is not taken for whole.
func TestRerunFailedChecks_APageOfJobsThatRepeatsItself_IsNotTakenForWhole(t *testing.T) {
	t.Parallel()
	s := manyJobsServer("failure", 50, listBareRepeatsPage, 3)

	require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, []string{"42"}, s.wholeRunRerunsSeen())
	assert.Empty(t, s.rerunsSeen())
}

// An instance with no total that pages properly is read to its empty or short
// last page.
func TestRerunFailedChecks_AnInstanceWithNoTotal_IsReadToItsLastPage(t *testing.T) {
	t.Parallel()
	for name, n := range map[string]int{"short last page": 120, "last page full": 100, "one page": 7} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := manyJobsServer("failure", n, listBarePaged, 2, n)

			require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

			assert.Equal(t, []string{"2", strconv.Itoa(n)}, s.rerunsSeen())
			assert.Empty(t, s.wholeRunRerunsSeen())
		})
	}
}

// A run past maxJobPages pages is more than the dashboard reads. The run goes
// again as a whole rather than a failure with no reason.
func TestRerunFailedChecks_ARunPastTheJobPageCap_RerunsTheRunAsAWhole(t *testing.T) {
	t.Parallel()
	s := manyJobsServer("failure", 1100, listPagedWithTotal, 2)

	require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, []string{"42"}, s.wholeRunRerunsSeen())
	assert.Empty(t, s.rerunsSeen())
}

// The cap is 20 pages of 50: a run that fits in them is still read.
func TestRerunFailedChecks_ARunOfExactlyTheJobPageCap_IsStillRead(t *testing.T) {
	t.Parallel()
	s := manyJobsServer("failure", 1000, listPagedWithTotal, 2)

	require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, []string{"2"}, s.rerunsSeen())
	assert.Empty(t, s.wholeRunRerunsSeen())
}

// A forge that refuses the whole-run rerun (a run still going) says so, and no
// single job is asked for in its place.
func TestRerunFailedChecks_AWholeRunRerunTheForgeRefuses_IsAnError(t *testing.T) {
	t.Parallel()
	s := manyJobsServer("failure", 120, listBareRepeatsPage, 3)
	s.runRerunStatus = http.StatusBadRequest

	err := s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	assert.Equal(t, []string{"42"}, s.wholeRunRerunsSeen())
	assert.Empty(t, s.rerunsSeen())
}

// A cancelled run is only a candidate: its jobs say whether one failed. When
// they can't be read whole nothing is known, so nothing is rerun and the
// refusal says why in words of its own.
func TestRerunFailedChecks_ACancelledRunWhoseJobsCantBeReadWhole_IsRefusedWithItsOwnCode(t *testing.T) {
	t.Parallel()
	s := manyJobsServer("cancelled", 120, listBareRepeatsPage, 3)

	err := s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	assert.False(t, dashboard.Sent(err), "nothing went to the forge")
	var tooLarge *dashboard.RunTooLargeError
	require.ErrorAs(t, err, &tooLarge)
	refusal := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionRerunChecks, err, nil)
	assert.Equal(t, dashboard.ActionRunTooLarge, refusal.Code)
	assert.Equal(t, "This run has more jobs than the dashboard can read, so it can't tell which failed. Rerun it on the forge.", refusal.Message)
	assert.Empty(t, s.rerunsSeen())
	assert.Empty(t, s.wholeRunRerunsSeen())
}
