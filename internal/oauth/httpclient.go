package oauth

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"syscall"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgereply"
	"golang.org/x/oauth2"
)

// httpTimeout bounds every call to the forge's OAuth endpoints.
const httpTimeout = 30 * time.Second

// client talks to a forge's token and account endpoints. It never follows a
// redirect: a token request carries the client secret, the code and the
// verifier in its body, and Go re-sends a 307 or 308 body to wherever it
// points. A redirect is returned as the answer, which fails the exchange.
var client = &http.Client{
	Timeout:       httpTimeout,
	Transport:     forgereply.DrainingTransport(ownTransport()),
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// ownTransport is a copy of http.DefaultTransport with its own connection
// pool. Closing the default's idle connections, as every httptest.Server.Close
// does, can lose the answer to a request under way: a 204 goes back into the
// pool before the caller has it, and a revocation is not sent twice.
func ownTransport() http.RoundTripper {
	if t, ok := http.DefaultTransport.(*http.Transport); ok {
		return t.Clone()
	}

	return http.DefaultTransport
}

type addressRuleKey struct{}

var errAddressRefused = errors.New("oauth: address refused")

// WithAddressRule limits the addresses the calls made on ctx may reach. allow
// is asked about the address actually dialled, after the name is resolved.
func WithAddressRule(ctx context.Context, allow func(net.IP) bool) context.Context {
	return context.WithValue(ctx, addressRuleKey{}, allow)
}

// clientFor is client, or one that keeps to ctx's address rule.
func clientFor(ctx context.Context) *http.Client {
	allow, ok := ctx.Value(addressRuleKey{}).(func(net.IP) bool)
	if !ok {
		return client
	}

	dialer := &net.Dialer{
		Timeout: httpTimeout,
		Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if ip := net.ParseIP(host); err != nil || ip == nil || !allow(ip) {
				return errAddressRefused
			}

			return nil
		},
	}
	// No proxy from the environment, since the rule has to see the real peer,
	// and no kept connection for a later call to reuse unchecked.
	transport := &http.Transport{Proxy: nil, DialContext: dialer.DialContext, DisableKeepAlives: true}

	return &http.Client{
		Timeout:       client.Timeout,
		Transport:     forgereply.DrainingTransport(transport),
		CheckRedirect: client.CheckRedirect,
	}
}

// withClient makes oauth2's token calls on ctx use clientFor(ctx).
func withClient(ctx context.Context) context.Context {
	return context.WithValue(ctx, oauth2.HTTPClient, clientFor(ctx))
}

// decode reads a forge's answer to a GET, up to limit bytes, and warns about
// one it can't decode. path is what the warning names.
func decode(ctx context.Context, forge dashboard.Forge, path string, resp *http.Response, limit int64, out any) error {
	err := json.NewDecoder(io.LimitReader(resp.Body, limit)).Decode(out)
	if err != nil {
		_ = resp.Body.Close() // reads the rest, so the length is the whole of it
		forgereply.Warn(ctx, forge, http.MethodGet, path, resp, err)
	}

	return err //nolint:wrapcheck // no caller passes on the decoder's text
}

// errorCode is what an OAuth error code looks like (RFC 6749 section 5.2).
var errorCode = regexp.MustCompile(`^[a-z_]{1,64}$`)

// redact reduces an error from a token request to its HTTP status and the
// standard error code. The body of an instance's answer can hold anything,
// including what was sent to it (a proxy or a hostile instance may echo the
// code, the client secret or the refresh token), so none of it is kept.
func redact(err error) string {
	if re, ok := errors.AsType[*oauth2.RetrieveError](err); ok {
		if re.ErrorCode != "" && errorCode.MatchString(re.ErrorCode) {
			return fmt.Sprintf("status %d, %s", re.Response.StatusCode, re.ErrorCode)
		}

		return fmt.Sprintf("status %d", re.Response.StatusCode)
	}

	// A transport error names the URL asked, which is the instance's own
	// address and holds no secret (the secret travels in the body).
	return "request failed"
}

// transportReason says why a request got no usable answer, in words that are
// safe to log. Go's own error can quote the bytes it could not parse, and a
// proxy or a hostile host can put what was sent to it in them, so none of that
// text is kept.
func transportReason(err error) string {
	if errors.Is(err, context.Canceled) {
		return "cancelled"
	}

	if netErr, ok := errors.AsType[net.Error](err); ok && netErr.Timeout() {
		return "timed out"
	}

	if _, ok := errors.AsType[*net.DNSError](err); ok {
		return "could not resolve the host"
	}

	if _, ok := errors.AsType[*tls.CertificateVerificationError](err); ok {
		return "certificate not trusted"
	}

	// The system's own fixed text, such as "connection refused".
	if errno, ok := errors.AsType[syscall.Errno](err); ok {
		return "network error: " + errno.Error()
	}

	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return "connection closed before an answer"
	}

	return "transport error or malformed answer"
}
