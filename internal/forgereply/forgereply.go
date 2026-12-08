// Package forgereply warns about a forge reply that arrived whole but could
// not be decoded, with enough to tell what sent it and nothing it said.
package forgereply

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync/atomic"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// maxContentType bounds the one thing a warning repeats from the sender.
const maxContentType = 128

// maxDrain bounds what Close reads of a body its reader gave up on.
const maxDrain = 8 << 20

// Transport counts the bytes of every response body, so a warning can say how
// long a reply was. It is for a client that reads a body before decoding it,
// and refuses one without reading it.
func Transport(base http.RoundTripper) http.RoundTripper {
	return transport{base: base}
}

// DrainingTransport also reads what is left of a successful body when it is
// closed, for a client whose decoder reads as it goes and gives up at the
// first byte it can't read.
func DrainingTransport(base http.RoundTripper) http.RoundTripper {
	return transport{base: base, drain: true}
}

type transport struct {
	base  http.RoundTripper
	drain bool
}

// RoundTrip passes base's error on as it is: the caller reads its type.
func (t transport) RoundTrip(req *http.Request) (*http.Response, error) {
	// The tally rides on the response's request: http.Client and the SDKs
	// replace the body, so Warn can't find it there.
	count := &tally{}
	req = req.WithContext(context.WithValue(req.Context(), tallyKey{}, count))
	resp, err := t.base.RoundTrip(req)
	if resp != nil && resp.Body != nil {
		resp.Request = req
		resp.Body = &countingBody{ReadCloser: resp.Body, tally: count, drain: t.drain && resp.StatusCode/100 == 2}
	}

	return resp, err //nolint:wrapcheck // a wrapping transport must not change the error
}

type tallyKey struct{}

type tally struct {
	n      int64
	ended  bool
	cutOff bool
	warned atomic.Bool
}

type countingBody struct {
	io.ReadCloser

	tally *tally
	drain bool
}

func (b *countingBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	b.tally.n += int64(n)
	switch {
	case errors.Is(err, io.EOF):
		b.tally.ended = true
	case err != nil:
		b.tally.cutOff = true
	}

	return n, err //nolint:wrapcheck // readers compare against io.EOF
}

// Close reads what is left first, where asked to.
func (b *countingBody) Close() error {
	if b.drain {
		b.drain = false
		_, _ = io.Copy(io.Discard, io.LimitReader(b, maxDrain))
	}

	return b.ReadCloser.Close() //nolint:wrapcheck // the body's own error
}

// Truncated reports a decoder running out of a reply that had arrived whole:
// the JSON stops short, not the connection. A decoder gives
// io.ErrUnexpectedEOF for both, so only the body's own ending tells them apart.
// A reply that only the connection closing ends can't be told, and is not one.
func Truncated(resp *http.Response, err error) bool {
	if !errors.Is(err, io.ErrUnexpectedEOF) || resp == nil || resp.Request == nil {
		return false
	}
	if resp.ProtoMajor == 1 && resp.ContentLength < 0 && len(resp.TransferEncoding) == 0 && !resp.Uncompressed {
		return false
	}
	count, ok := resp.Request.Context().Value(tallyKey{}).(*tally)

	return ok && count.ended && !count.cutOff
}

// Warn logs one warning, once for a reply, if err says resp, a successful reply read to its end,
// could not be decoded. It does nothing for any other error, so a caller can
// hand it every failure. The error itself is left out, since a decoder quotes
// the body, and so is path's query string.
func Warn(ctx context.Context, forge dashboard.Forge, method, path string, resp *http.Response, err error) {
	if resp == nil || resp.StatusCode/100 != 2 || (!dashboard.Undecodable(err) && !Truncated(resp, err)) {
		return
	}
	length := resp.ContentLength
	if resp.Request != nil {
		if count, ok := resp.Request.Context().Value(tallyKey{}).(*tally); ok {
			// A cut-off reply is a failure to reach the forge, not a bad one.
			if count.cutOff {
				return
			}
			if count.warned.Swap(true) {
				return
			}
			length = count.n
		}
	}
	path, _, _ = strings.Cut(path, "?")
	contentType := resp.Header.Get("Content-Type")
	contentType = contentType[:min(len(contentType), maxContentType)]
	slog.WarnContext(ctx, "forge reply could not be decoded",
		"forge", forge, "method", method, "path", path, "status", resp.StatusCode,
		"content_type", contentType, "body_length", length)
}
