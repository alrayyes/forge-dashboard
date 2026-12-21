package api

import (
	"bytes"
	"encoding/json"
	"mime"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// maxCapturedBody bounds what the access log keeps of a failed answer's body.
// Error bodies are a sentence; one past this isn't an error body.
const maxCapturedBody = 4 << 10

// The event attributes a failed answer's JSON error body is kept under (#8220).
const (
	responseMessageAttr = "response_message"
	responseCodeAttr    = "response_code"
)

// responseAttrs reads the message and code out of the JSON error body of an
// answer that ended 4xx or 5xx, as event attributes. Both are masked as a log
// line is, stripped of control characters and cut to the event field bound.
// An answer that isn't a failure, isn't a JSON object, or has a body that
// was too big to keep yields nil.
func responseAttrs(status int, header http.Header, body []byte, tooBig bool) map[string]string {
	if status < http.StatusBadRequest || tooBig || len(body) == 0 {
		return nil
	}
	if mt, _, err := mime.ParseMediaType(header.Get("Content-Type")); err != nil || mt != "application/json" {
		return nil
	}
	var parsed struct {
		Error any `json:"error"`
		Code  any `json:"code"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil
	}

	out := map[string]string{}
	if msg, ok := parsed.Error.(string); ok {
		if text := eventText(msg); text != "" {
			out[responseMessageAttr] = text
		}
	}
	if code, ok := parsed.Code.(string); ok {
		if text := eventText(code); text != "" {
			out[responseCodeAttr] = text
		}
	}
	if len(out) == 0 {
		return nil
	}

	return out
}

// eventText is s as an event attribute may hold it: each control character
// replaced by a space, then masked, then cut to the field bound on a
// character boundary.
func eventText(s string) string {
	// Strip first: a control character inside a credential would otherwise
	// split it from its key and hide it from the mask.
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}

		return r
	}, s)
	s = maskLogText(strings.Join(strings.Fields(s), " "))
	if len(s) > serverevent.MaxFieldLength {
		cut := serverevent.MaxFieldLength
		for cut > 0 && !utf8.RuneStart(s[cut]) {
			cut--
		}
		s = s[:cut]
	}

	return s
}

// bodyTail keeps the first maxCapturedBody bytes of a failed answer.
type bodyTail struct {
	buf    bytes.Buffer
	tooBig bool
}

func (b *bodyTail) add(p []byte) {
	if room := maxCapturedBody - b.buf.Len(); len(p) > room {
		b.tooBig = true
		p = p[:room]
	}
	b.buf.Write(p)
}
