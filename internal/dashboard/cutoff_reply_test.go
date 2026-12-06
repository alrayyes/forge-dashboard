package dashboard_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// firstGood answers its first fetch as a forge that was read well, then hands
// every later fetch to the real client, so only the failure under test goes
// over a connection.
type firstGood struct {
	dashboard.Source
	calls atomic.Int32
}

func (f *firstGood) Fetch(ctx context.Context) dashboard.Result {
	if f.calls.Add(1) == 1 {
		return dashboard.Result{Health: dashboard.ForgeHealth{Forge: f.Forge(), Reachable: true}}
	}

	return f.Source.Fetch(ctx)
}

// cutOffServer promises 1000 bytes of JSON and drops the connection after a
// few, so the headers arrive and the body does not.
func cutOffServer(t *testing.T) *httptest.Server {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Length", "1000")
		_, _ = w.Write([]byte(`[{"data":`))
	}))
	t.Cleanup(srv.Close)

	return srv
}

// wholeNotJSONServer answers a whole body that is not JSON.
func wholeNotJSONServer(t *testing.T) *httptest.Server {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte("<html>not json</html>"))
	}))
	t.Cleanup(srv.Close)

	return srv
}

func clientsByName() map[string]func(url string) dashboard.Source {
	return map[string]func(string) dashboard.Source{
		"GitHub GraphQL": func(url string) dashboard.Source { return github.NewClient("token", "", url) },
		"GitHub REST":    func(url string) dashboard.Source { return github.NewClient("", "someone", url) },
		"Forgejo": func(url string) dashboard.Source {
			return dashboard.NewGenericSource(dashboard.ForgeForgejo, forgejo.NewClient(url, "token", ""), dashboard.DefaultMaxConcurrency)
		},
	}
}

func shownHealth(t *testing.T, a *dashboard.Aggregator, forge dashboard.Forge) dashboard.ForgeHealth {
	t.Helper()

	for _, h := range a.Get().Forges {
		if h.Forge == forge {
			return h
		}
	}
	require.Failf(t, "no health", "forge %s", forge)

	return dashboard.ForgeHealth{}
}

// A reply cut off after its headers got no complete response. It is held like
// a reset connection until ForgeFailureThreshold fetches in a row fail, and
// shown then (#4977).
func TestAggregator_AReplyCutOffAfterItsHeadersIsHeldBelowTheThreshold(t *testing.T) {
	t.Parallel()

	for name, build := range clientsByName() {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			src := &firstGood{Source: build(cutOffServer(t).URL)}
			a := dashboard.NewAggregator([]dashboard.Source{src})
			forge := src.Forge()

			a.Refresh(t.Context())
			require.True(t, shownHealth(t, a, forge).Reachable)

			for i := 1; i < dashboard.ForgeFailureThreshold; i++ {
				a.Refresh(t.Context())
				assert.True(t, shownHealth(t, a, forge).Reachable, "failure %d is held", i)
			}

			a.Refresh(t.Context())
			h := shownHealth(t, a, forge)
			assert.False(t, h.Reachable, "failure %d is shown", dashboard.ForgeFailureThreshold)
			assert.Equal(t, dashboard.ForgeErrorUnreachable, h.ErrorKind)
		})
	}
}

// A body that arrived whole but is not JSON is no transport fault: it is
// shown at once, on the first failure. (The GitHub REST client files it as
// unreachable with no fault, the others as unknown; neither is held.)
func TestAggregator_AWholeBodyThatIsNotJSONIsShownAtOnce(t *testing.T) {
	t.Parallel()

	for name, build := range clientsByName() {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			src := &firstGood{Source: build(wholeNotJSONServer(t).URL)}
			a := dashboard.NewAggregator([]dashboard.Source{src})

			a.Refresh(t.Context())
			a.Refresh(t.Context())

			h := shownHealth(t, a, src.Forge())
			assert.False(t, h.Reachable)
			assert.Equal(t, wholeBodyKind[name], h.ErrorKind)
		})
	}
}

// wholeBodyKind is the kind each client files a whole body that is not JSON
// under. The GitHub REST client calls it unreachable, with no fault to hold it.
var wholeBodyKind = map[string]dashboard.ForgeErrorKind{
	"GitHub GraphQL": dashboard.ForgeErrorUnknown,
	"GitHub REST":    dashboard.ForgeErrorUnreachable,
	"Forgejo":        dashboard.ForgeErrorUnknown,
}

// serverAnswering sends status and a body cut off after its headers.
func serverAnswering(t *testing.T, status int, body string) *httptest.Server {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Length", "1000")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)

	return srv
}

func forgejoSource(url string) dashboard.Source {
	return dashboard.NewGenericSource(dashboard.ForgeForgejo, forgejo.NewClient(url, "token", ""), dashboard.DefaultMaxConcurrency)
}

// On the SDK path (which flattens a read error to text, so these pass without
// the 2xx guard; the raw-request tests in the forgejo package pin that guard):
// a refusal keeps its own kind when its body is cut off too: only a reply that
// was going to succeed is a lost connection.
func TestForgejoFetch_SDKPathARefusalWithACutOffBodyKeepsItsKind(t *testing.T) {
	t.Parallel()

	for status, kind := range map[int]dashboard.ForgeErrorKind{
		http.StatusUnauthorized: dashboard.ForgeErrorUnauthorized,
		http.StatusNotFound:     dashboard.ForgeErrorNotFound,
	} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			t.Parallel()

			res := forgejoSource(serverAnswering(t, status, `{"mess`).URL).Fetch(t.Context())

			assert.Equal(t, kind, res.Health.ErrorKind)
		})
	}
}

// SDK path only, like the test above: a real response carries no fault of the
// connection, only a request that got none does.
func TestForgejoFetch_SDKPathAnErrorStatusWithACutOffBodyHasNoFault(t *testing.T) {
	t.Parallel()

	res := forgejoSource(serverAnswering(t, http.StatusServiceUnavailable, `{"mess`).URL).Fetch(t.Context())

	require.NotNil(t, res.Failed)
	assert.Empty(t, res.Failed.Fault)
}

// A whole body that is not JSON is unknown, not a lost connection.
func TestForgejoFetch_AWholeBodyThatIsNotJSONIsUnknown(t *testing.T) {
	t.Parallel()

	res := forgejoSource(wholeNotJSONServer(t).URL).Fetch(t.Context())

	assert.Equal(t, dashboard.ForgeErrorUnknown, res.Health.ErrorKind)
}
