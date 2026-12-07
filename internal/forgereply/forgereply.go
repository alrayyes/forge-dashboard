// Package forgereply warns about a forge reply that arrived whole but could
// not be decoded, with enough to tell what sent it and nothing it said.
package forgereply

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// maxDrain bounds what Close reads of a body its reader gave up on.
const maxDrain = 8 << 20

// Transport counts the bytes of every response body, so a warning can say how
// long a reply was after a decoder stopped part way through it.
func Transport(base http.RoundTripper) http.RoundTripper {
	return transport{base: base}
}

type transport struct{ base http.RoundTripper }

// RoundTrip passes base's error on as it is: the caller reads its type.
func (t transport) RoundTrip(req *http.Request) (*http.Response, error) {
	// The tally rides on the response's request: http.Client and the SDKs
	// replace the body, so Warn can't find it there.
	count := &tally{}
	req = req.WithContext(context.WithValue(req.Context(), tallyKey{}, count))
	resp, err := t.base.RoundTrip(req)
	if resp != nil && resp.Body != nil {
		resp.Request = req
		resp.Body = &countingBody{ReadCloser: resp.Body, tally: count}
	}

	return resp, err //nolint:wrapcheck // a wrapping transport must not change the error
}

type tallyKey struct{}

type tally struct {
	n      int64
	cutOff bool
}

type countingBody struct {
	io.ReadCloser

	tally  *tally
	closed bool
}

func (b *countingBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	b.tally.n += int64(n)
	if err != nil && !errors.Is(err, io.EOF) {
		b.tally.cutOff = true
	}

	return n, err //nolint:wrapcheck // readers compare against io.EOF
}

// Close reads what is left first. A decoder gives up at the first byte it
// can't read, which says nothing about the length.
func (b *countingBody) Close() error {
	if !b.closed {
		b.closed = true
		_, _ = io.Copy(io.Discard, io.LimitReader(b, maxDrain))
	}

	return b.ReadCloser.Close() //nolint:wrapcheck // the body's own error
}

// Warn logs one warning if err says resp, a successful reply read to its end,
// could not be decoded. It does nothing for any other error, so a caller can
// hand it every failure. The error itself is left out, since a decoder quotes
// the body, and so is path's query string.
func Warn(ctx context.Context, forge dashboard.Forge, method, path string, resp *http.Response, err error) {
	if resp == nil || resp.StatusCode/100 != 2 || !undecodable(err) {
		return
	}
	length := resp.ContentLength
	if resp.Request != nil {
		if count, ok := resp.Request.Context().Value(tallyKey{}).(*tally); ok {
			// A cut-off reply is a failure to reach the forge, not a bad one.
			if count.cutOff {
				return
			}
			length = count.n
		}
	}
	path, _, _ = strings.Cut(path, "?")
	slog.WarnContext(ctx, "forge reply could not be decoded",
		"forge", forge, "method", method, "path", path, "status", resp.StatusCode,
		"content_type", resp.Header.Get("Content-Type"), "body_length", length)
}

func undecodable(err error) bool {
	var syntax *json.SyntaxError
	var kind *json.UnmarshalTypeError
	var when *time.ParseError

	return errors.As(err, &syntax) || errors.As(err, &kind) || errors.As(err, &when)
}
