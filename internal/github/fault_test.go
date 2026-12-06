package github_test

import (
	"net"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// closedURL is the address of a server that is not listening.
func closedURL(t *testing.T) string {
	t.Helper()

	l, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	addr := l.Addr().String()
	require.NoError(t, l.Close())

	return "http://" + addr
}

// The fault is read from the transport error before it is flattened to text
// (#4977), on the GraphQL path.
func TestFetch_GraphQLRefusedConnectionIsAListingFault(t *testing.T) {
	t.Parallel()

	res := github.NewClient("token", "", closedURL(t)).Fetch(t.Context())

	require.False(t, res.Health.Reachable)
	require.NotNil(t, res.Failed)
	assert.Equal(t, dashboard.FailedRequestListing, res.Failed.Request)
	assert.Equal(t, dashboard.FaultRefused, res.Failed.Fault)
}

// And on the REST path of a forge read by user name alone.
func TestFetch_RESTRefusedConnectionIsAListingFault(t *testing.T) {
	t.Parallel()

	res := github.NewClient("", "someone", closedURL(t)).Fetch(t.Context())

	require.False(t, res.Health.Reachable)
	require.NotNil(t, res.Failed)
	assert.Equal(t, dashboard.FailedRequestListing, res.Failed.Request)
	assert.Equal(t, dashboard.FaultRefused, res.Failed.Fault)
}

// A reply cut off after its headers is a request that got no complete
// response: it is held below the failure threshold like a reset connection,
// not shown at once as an unknown failure (#4977).
func TestFetch_AReplyCutOffMidBodyIsAResetNotAnUnknownFailure(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Length", "1000")
		_, _ = w.Write([]byte(`{"data":{"viewer":`))
		// Fewer bytes than promised: the server drops the connection.
	}))
	t.Cleanup(srv.Close)

	res := github.NewClient("token", "", srv.URL).Fetch(t.Context())

	require.False(t, res.Health.Reachable)
	assert.Equal(t, dashboard.ForgeErrorUnreachable, res.Health.ErrorKind)
	require.NotNil(t, res.Failed)
	assert.Equal(t, dashboard.FaultReset, res.Failed.Fault)
}

// A body that arrived whole but is not JSON is not a transport fault: it stays
// an unknown failure and is shown at once.
func TestFetch_AWholeBodyThatIsNotJSONStaysUnknown(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("<html>not json</html>"))
	}))
	t.Cleanup(srv.Close)

	res := github.NewClient("token", "", srv.URL).Fetch(t.Context())

	assert.Equal(t, dashboard.ForgeErrorUnknown, res.Health.ErrorKind)
}

func failedRequest(t *testing.T, res dashboard.Result) dashboard.FailedRequest {
	t.Helper()

	require.False(t, res.Health.Reachable)
	require.NotNil(t, res.Failed)

	return res.Failed.Request
}

// What was being asked is told where the request is made, not guessed from the
// plan (#4977). An App installation lists its repositories, then queries them.
func TestAppFetch_AFailedInstallationListingIsListing(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b")
	s.failListing.Store(true)

	assert.Equal(t, dashboard.FailedRequestListing, failedRequest(t, s.client().Fetch(t.Context())))
}

func TestAppFetch_AFailedBatchAfterTheListingIsQuerying(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b")
	s.failBatches.Store(true)

	assert.Equal(t, dashboard.FailedRequestQuerying, failedRequest(t, s.client().Fetch(t.Context())))
}

func TestAppFetch_AFailedBatchOfChangedReposIsQuerying(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b", "c")
	client := s.client()
	client.Fetch(t.Context())
	s.pushedAt["b"] = "2026-02-01T00:00:00Z"
	s.failBatches.Store(true)

	assert.Equal(t, dashboard.FailedRequestQuerying, failedRequest(t, client.Fetch(dashboard.WithIncremental(t.Context()))))
}

// A token's viewer query lists and queries in one call, so it is called a
// listing: the repositories could not be read at all.
func TestFetch_ATokenQueryThatFailsIsListing(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "down", http.StatusInternalServerError)
	}))
	t.Cleanup(srv.Close)

	assert.Equal(t, dashboard.FailedRequestListing, failedRequest(t, github.NewClient("token", "", srv.URL).Fetch(t.Context())))
}
