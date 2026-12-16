package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type facetCountBody struct {
	Value string `json:"value"`
	Count int    `json:"count"`
}

type eventFacetsBody struct {
	Severity  []facetCountBody `json:"severity"`
	Subject   []facetCountBody `json:"subject"`
	Initiator []facetCountBody `json:"initiator"`
	Repo      []facetCountBody `json:"repo"`
	Window    []facetCountBody `json:"window"`
}

func facetCounts(fs []facetCountBody) map[string]int {
	out := map[string]int{}
	for _, f := range fs {
		out[f.Value] = f.Count
	}

	return out
}

func readFacets(t *testing.T, srv string, cookie *http.Cookie, query string) eventFacetsBody {
	t.Helper()

	req, got := record(t, http.MethodGet, srv+eventLogPath+"/facets"+query, cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var body eventFacetsBody
	require.NoError(t, json.Unmarshal(got.body, &body))

	return body
}

func TestServerEventFacets_CountEachFilterWithTheOthersApplied(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t,
		forgeEvent("merge", serverevent.SeverityInfo),
		forgeEvent("close", serverevent.SeverityWarn),
		forgeEvent("image", serverevent.SeverityWarn),
		serverevent.Event{Type: serverevent.TypeStream, Subject: "stream", Severity: serverevent.SeverityError})

	for name, tc := range map[string]struct {
		query string
		got   func(eventFacetsBody) map[string]int
		want  map[string]int
	}{
		"subjects under a type":         {"?type=forge_call", func(b eventFacetsBody) map[string]int { return facetCounts(b.Subject) }, map[string]int{"merge": 1, "close": 1, "image": 1}},
		"subjects under a severity":     {"?type=forge_call&minSeverity=warn", func(b eventFacetsBody) map[string]int { return facetCounts(b.Subject) }, map[string]int{"close": 1, "image": 1}},
		"severity leaves its own out":   {"?type=forge_call&minSeverity=warn", func(b eventFacetsBody) map[string]int { return facetCounts(b.Severity) }, map[string]int{"info": 1, "warn": 2}},
		"a chosen subject is kept at 0": {"?type=stream&subject=merge", func(b eventFacetsBody) map[string]int { return facetCounts(b.Subject) }, map[string]int{"stream": 1, "merge": 0}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tc.want, tc.got(readFacets(t, srv, cookie, tc.query)))
		})
	}
}

func TestServerEventFacets_IgnoreWhatPagesARead(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t, forgeEvent("merge", serverevent.SeverityInfo), forgeEvent("close", serverevent.SeverityInfo))

	got := readFacets(t, srv, cookie, "?limit=1&before=nonsense")

	assert.Equal(t, map[string]int{"merge": 1, "close": 1}, facetCounts(got.Subject))
}

func TestServerEventFacets_RefuseWhatTheListRefuses(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t)

	_, got := record(t, http.MethodGet, srv+eventLogPath+"/facets?type=nope", cookie)

	assert.Equal(t, http.StatusBadRequest, got.status)
}

func TestServerEventFacets_TheMCPToolCountsTheFilters(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t, forgeEvent("merge", serverevent.SeverityInfo), forgeEvent("close", serverevent.SeverityWarn))

	session := connectMCP(t, srv, createAPIToken(t, srv, cookie))
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name: "get_server_event_facets", Arguments: map[string]any{"minSeverity": "warn"},
	})

	require.NoError(t, err)
	require.False(t, result.IsError)
	body, _ := plainStructured(t, result).(map[string]any)
	subjects, _ := body["subject"].([]any)
	require.Len(t, subjects, 1)
	assert.Equal(t, "close", subjects[0].(map[string]any)["value"])
}

func TestServerEventFacets_AServerWithoutAnEventLogAnswersEmptyLists(t *testing.T) {
	t.Parallel()
	forge := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(forge.Close)
	srv, cookie := imagesServer(t, forge, func(d *api.Deps) { d.ServerEventLog = nil })

	got := readFacets(t, srv, cookie, "")

	assert.Empty(t, got.Subject)
}
