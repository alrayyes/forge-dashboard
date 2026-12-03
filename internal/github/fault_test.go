package github_test

import (
	"net"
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
