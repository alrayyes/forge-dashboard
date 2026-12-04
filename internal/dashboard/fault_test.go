package dashboard_test

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"syscall"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// getFrom is the error a client gets from asking server.
func getFrom(t *testing.T, client *http.Client, target string) error {
	t.Helper()

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, target, nil)
	require.NoError(t, err)
	resp, err := client.Do(req)
	if err == nil {
		_ = resp.Body.Close()
	}

	return fmt.Errorf("get %s: %w", target, err)
}

// The fault is read from the transport error itself, before anything flattens
// it to text (#4977). These are the errors a real client returns.
func TestFaultOf_ReadsRealTransportErrors(t *testing.T) {
	t.Parallel()

	t.Run("a refused connection", func(t *testing.T) {
		t.Parallel()
		l, err := net.Listen("tcp", "127.0.0.1:0")
		require.NoError(t, err)
		addr := l.Addr().String()
		require.NoError(t, l.Close())

		assert.Equal(t, dashboard.FaultRefused, dashboard.FaultOf(getFrom(t, http.DefaultClient, "http://"+addr)))
	})

	t.Run("a host that does not resolve", func(t *testing.T) {
		t.Parallel()

		assert.Equal(t, dashboard.FaultDNS, dashboard.FaultOf(getFrom(t, http.DefaultClient, "http://forge.invalid/")))
	})

	t.Run("a server that takes too long", func(t *testing.T) {
		t.Parallel()
		release := make(chan struct{})
		srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-release }))
		t.Cleanup(func() { close(release); srv.Close() })

		assert.Equal(t, dashboard.FaultTimeout, dashboard.FaultOf(getFrom(t, &http.Client{Timeout: 50 * time.Millisecond}, srv.URL)))
	})

	t.Run("a deadline on the context", func(t *testing.T) {
		t.Parallel()

		assert.Equal(t, dashboard.FaultTimeout, dashboard.FaultOf(fmt.Errorf("read: %w", context.DeadlineExceeded)))
	})

	t.Run("a certificate nobody vouches for", func(t *testing.T) {
		t.Parallel()
		srv := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
		t.Cleanup(srv.Close)

		assert.Equal(t, dashboard.FaultTLS, dashboard.FaultOf(getFrom(t, &http.Client{}, srv.URL)))
	})

	t.Run("a peer that hangs up", func(t *testing.T) {
		t.Parallel()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			conn, _, err := w.(http.Hijacker).Hijack()
			if err == nil {
				_ = conn.Close()
			}
		}))
		t.Cleanup(srv.Close)

		assert.Equal(t, dashboard.FaultReset, dashboard.FaultOf(getFrom(t, &http.Client{Transport: &http.Transport{DisableKeepAlives: true}}, srv.URL)))
	})
}

func TestFaultOf_ReadsWrappedErrorNumbersAndTypes(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		err  error
		want dashboard.Fault
	}{
		{"reset by peer", &url.Error{Op: "Get", URL: "https://x.test", Err: &net.OpError{Op: "read", Err: syscall.ECONNRESET}}, dashboard.FaultReset},
		{"broken pipe", fmt.Errorf("write: %w", syscall.EPIPE), dashboard.FaultReset},
		{"unexpected eof", fmt.Errorf("read: %w", io.ErrUnexpectedEOF), dashboard.FaultReset},
		{"too many open files", &net.OpError{Op: "dial", Err: syscall.EMFILE}, dashboard.FaultResources},
		{"file table full", fmt.Errorf("dial: %w", syscall.ENFILE), dashboard.FaultResources},
		{"out of memory", fmt.Errorf("dial: %w", syscall.ENOMEM), dashboard.FaultResources},
		{"no buffer space", fmt.Errorf("dial: %w", syscall.ENOBUFS), dashboard.FaultResources},
		{"no local ports", &net.OpError{Op: "dial", Err: syscall.EADDRNOTAVAIL}, dashboard.FaultResources},
		{"unknown authority", x509.UnknownAuthorityError{}, dashboard.FaultTLS},
		{"wrong host name", x509.HostnameError{}, dashboard.FaultTLS},
		{"tls record", tls.RecordHeaderError{Msg: "first record does not look like a TLS handshake"}, dashboard.FaultTLS},
		{"a lookup that timed out is a dns fault", &net.DNSError{Err: "i/o timeout", IsTimeout: true}, dashboard.FaultDNS},
		{"a net timeout", &net.OpError{Op: "dial", Err: timeoutError{}}, dashboard.FaultTimeout},
		{"cancelled by the caller", context.Canceled, ""},
		{"plain text", errors.New("boom"), ""},
		{"nothing", nil, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tc.want, dashboard.FaultOf(tc.err))
		})
	}
}

type timeoutError struct{}

func (timeoutError) Error() string   { return "i/o timeout" }
func (timeoutError) Timeout() bool   { return true }
func (timeoutError) Temporary() bool { return true }

// The fault is one of six words, so no address or text can ride along.
func TestFaultOf_IsOneOfTheDocumentedWords(t *testing.T) {
	t.Parallel()

	err := &url.Error{Op: "Get", URL: "https://10.1.2.3:8443/x?key=abc", Err: &net.OpError{Op: "dial", Addr: &net.TCPAddr{IP: net.IPv4(10, 1, 2, 3), Port: 8443}, Err: syscall.ECONNREFUSED}}

	assert.Contains(t, []dashboard.Fault{
		dashboard.FaultTimeout, dashboard.FaultDNS, dashboard.FaultRefused,
		dashboard.FaultReset, dashboard.FaultTLS, dashboard.FaultResources,
	}, dashboard.FaultOf(err))
}

func TestResult_FailedByCarriesTheRequestAndTheClientErrorsFault(t *testing.T) {
	t.Parallel()

	res := dashboard.Result{}.FailedBy(dashboard.FailedRequestListing, &dashboard.ClientError{
		Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("dial tcp 10.0.0.1:443: refused"), Fault: dashboard.FaultRefused,
	})

	require.NotNil(t, res.Failed)
	assert.Equal(t, dashboard.FailedRequestListing, res.Failed.Request)
	assert.Equal(t, dashboard.FaultRefused, res.Failed.Fault)
}

func TestResult_FailedByReadsTheFaultOfAnErrorThatIsNotAClientError(t *testing.T) {
	t.Parallel()

	res := dashboard.Result{}.FailedBy(dashboard.FailedRequestQuerying, fmt.Errorf("x: %w", syscall.ECONNREFUSED))

	require.NotNil(t, res.Failed)
	assert.Equal(t, dashboard.FaultRefused, res.Failed.Fault)
}
