package api_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func forgeCallEvents(sink *eventSink) []serverevent.Event {
	var calls []serverevent.Event
	for _, e := range sink.events() {
		if e.Type == serverevent.TypeForgeCall {
			calls = append(calls, e)
		}
	}

	return calls
}

// eventText is every string an event holds, so a test can prove none carries a
// given value.
func eventText(e serverevent.Event) string {
	var b strings.Builder
	b.WriteString(e.Subject + " " + e.Code)
	for k, v := range e.Attrs {
		b.WriteString(" " + k + "=" + v)
	}

	return b.String()
}

func refuseImage(t *testing.T, raw string) []serverevent.Event {
	t.Helper()
	forge := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(forge.Close)
	sink := &eventSink{}
	srv, cookie := imagesServer(t, forge, func(d *api.Deps) { d.ServerEvents = sink })

	resp := getImage(t, srv, cookie, "forgejo", raw)
	_ = resp.Body.Close()

	return forgeCallEvents(sink)
}

func TestImages_AnUnlistedHostIsRecordedAsAForgeCallRefusal(t *testing.T) {
	t.Parallel()

	calls := refuseImage(t, "https://cdn.example.org/a/b.png?sig=secret")

	require.Len(t, calls, 1)
	assert.Equal(t, map[string]string{"forge": "forgejo", "host": "cdn.example.org", "kind": "image"}, calls[0].Attrs)
}

func TestImages_ARefusedImageEventHoldsNoPathOrQuery(t *testing.T) {
	t.Parallel()

	calls := refuseImage(t, "https://cdn.example.org/a/b.png?sig=secret")

	require.Len(t, calls, 1)
	assert.NotContains(t, eventText(calls[0]), "secret")
}

func TestImages_ARefusedImageEventIsCodedRefused(t *testing.T) {
	t.Parallel()

	calls := refuseImage(t, "https://cdn.example.org/a.png")

	require.Len(t, calls, 1)
	assert.Equal(t, "refused", calls[0].Code)
	assert.Equal(t, serverevent.SeverityWarn, calls[0].Severity, "a refusal shows under warnings and errors")
}

func TestImages_ARefusedHostIsRecordedOnceHoweverOftenThePageAsks(t *testing.T) {
	t.Parallel()
	forge := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(forge.Close)
	sink := &eventSink{}
	srv, cookie := imagesServer(t, forge, func(d *api.Deps) { d.ServerEvents = sink })

	for _, raw := range []string{"https://cdn.example.org/a.png", "https://cdn.example.org/b.png"} {
		resp := getImage(t, srv, cookie, "forgejo", raw)
		_ = resp.Body.Close()
	}

	assert.Len(t, forgeCallEvents(sink), 1)
}

func TestImages_AHostIsTheSameHostInAnyCase(t *testing.T) {
	t.Parallel()
	forge := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(forge.Close)
	sink := &eventSink{}
	srv, cookie := imagesServer(t, forge, func(d *api.Deps) { d.ServerEvents = sink })

	for _, raw := range []string{"https://cdn.example.org/a.png", "https://CDN.Example.org./a.png"} {
		resp := getImage(t, srv, cookie, "forgejo", raw)
		_ = resp.Body.Close()
	}

	assert.Len(t, forgeCallEvents(sink), 1)
}

func TestImages_TheRefusedHostsRecordedAreBounded(t *testing.T) {
	t.Parallel()
	forge := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(forge.Close)
	sink := &eventSink{}
	srv, cookie := imagesServer(t, forge, func(d *api.Deps) { d.ServerEvents = sink })

	for i := range 300 {
		resp := getImage(t, srv, cookie, "forgejo", fmt.Sprintf("https://h%d.example.org/a.png", i))
		_ = resp.Body.Close()
	}

	assert.Len(t, forgeCallEvents(sink), 256)
}
