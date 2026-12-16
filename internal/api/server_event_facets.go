package api

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// serverEventFacetsPattern is the route, quiet in the access log like the list.
const serverEventFacetsPattern = "GET /api/v1/server-events/facets"

type facetCountBody struct {
	Value string `json:"value"`
	Count int    `json:"count"`
}

type serverEventFacets struct {
	Severity  []facetCountBody `json:"severity"`
	Subject   []facetCountBody `json:"subject"`
	Initiator []facetCountBody `json:"initiator"`
	Repo      []facetCountBody `json:"repo"`
	Window    []facetCountBody `json:"window"`
}

func facetBodies(in []serverevent.FacetCount) []facetCountBody {
	out := make([]facetCountBody, 0, len(in))
	for _, c := range in {
		out = append(out, facetCountBody{Value: c.Value, Count: c.Count})
	}

	return out
}

// facetQuery checks f as the list would. What pages a read (limit, before,
// number) doesn't narrow a count, so it is dropped rather than checked.
func facetQuery(f serverEventFilter) (serverevent.Query, error) {
	f.Limit, f.Before, f.Number = nil, "", nil

	return f.query()
}

// readServerEventFacets counts each filter's choices over the others in q.
func readServerEventFacets(ctx context.Context, deps Deps, q serverevent.Query) (serverEventFacets, error) {
	res := serverEventFacets{
		Severity: []facetCountBody{}, Subject: []facetCountBody{}, Initiator: []facetCountBody{},
		Repo: []facetCountBody{}, Window: []facetCountBody{},
	}
	if deps.ServerEventLog == nil {
		return res, nil
	}
	facets, err := deps.ServerEventLog.Facets(ctx, q)
	if err != nil {
		return res, fmt.Errorf("read server event facets: %w", err)
	}

	return serverEventFacets{
		Severity: facetBodies(facets.Severity), Subject: facetBodies(facets.Subject),
		Initiator: facetBodies(facets.Initiator), Repo: facetBodies(facets.Repo), Window: facetBodies(facets.Window),
	}, nil
}

// handleServerEventFacets serves the counts that let the audit log's filters
// narrow each other.
func handleServerEventFacets(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		filter, err := serverEventFilterFrom(r.URL.Query())
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody(err.Error()))

			return
		}
		q, err := facetQuery(filter)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody(err.Error()))

			return
		}
		res, err := readServerEventFacets(r.Context(), deps, q)
		if err != nil {
			slog.ErrorContext(r.Context(), "server event facets: read failed", "error", err)
			writeJSON(w, http.StatusInternalServerError, errorBody("couldn't read the server events"))

			return
		}

		writeJSON(w, http.StatusOK, res)
	}
}

// addServerEventFacetsTool registers get_server_event_facets, the MCP read of
// what the facets route serves.
func addServerEventFacetsTool(server *mcp.Server, deps Deps) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "get_server_event_facets",
		Description: "Count what each filter of get_server_events would keep: for severity, " +
			"subject, initiator, repo and window (the last hour, day and week), each choice with how " +
			"many events it matches when every other filter is applied and its own left out. " +
			"Takes the same filters as get_server_events and ignores limit, before and number. " +
			"A value you chose that the others rule out comes back with 0. " + initiatorToolText() +
			" Read-only, served from this app's own store, and it costs no forge budget.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input serverEventFilter) (*mcp.CallToolResult, serverEventFacets, error) {
		q, err := facetQuery(input)
		if err != nil {
			return nil, serverEventFacets{}, err
		}
		res, err := readServerEventFacets(ctx, deps, q)

		return nil, res, err
	})
}
