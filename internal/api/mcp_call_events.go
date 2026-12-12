package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// toolCallMethod is the JSON-RPC method that runs a tool.
const toolCallMethod = "tools/call"

// unknownTool stands for a name the server doesn't serve. That name is the
// caller's own text, so it is never stored.
const unknownTool = "unknown"

// The outcome codes of an MCP call.
const (
	mcpCallDone    = "done"
	mcpCallFailed  = "failed"
	mcpCallRefused = "refused"
)

// servedTool reports whether the MCP server registers a tool by this name.
func servedTool(name string) bool {
	_, covers := mcpToolOperations[name]

	return covers || slices.Contains(mcpStreamTools, name)
}

// recordMCPCall stores one tool call: which tool, how it ended and who made
// it. Arguments and results are never kept.
func recordMCPCall(ctx context.Context, events EventRecorder, tool, code string, started time.Time) {
	if !servedTool(tool) {
		tool = unknownTool
	}

	actor := "anonymous"
	if u, ok := auth.UserFromContext(ctx); ok {
		actor = u.Username
	}

	severity := serverevent.SeverityInfo
	if code != mcpCallDone {
		severity = serverevent.SeverityWarn
	}

	// The recorder is a buffer that never blocks and never fails, as in
	// recordRequestEvent.
	_ = events.Record(context.WithoutCancel(ctx), serverevent.Event{
		At: started, Type: serverevent.TypeMCPCall, Severity: severity, Subject: tool,
		DurationMS: time.Since(started).Milliseconds(), Code: code, Actor: actor,
	})
}

// recordToolCalls is the MCP server's middleware that records every tool call
// it runs.
func recordToolCalls(events EventRecorder) mcp.Middleware {
	return func(next mcp.MethodHandler) mcp.MethodHandler {
		return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
			if method != toolCallMethod {
				return next(ctx, method, req)
			}

			started := time.Now()
			res, err := next(ctx, method, req)

			tool := ""
			if params, ok := req.GetParams().(*mcp.CallToolParamsRaw); ok {
				tool = params.Name
			}
			code := mcpCallDone
			if result, ok := res.(*mcp.CallToolResult); err != nil || (ok && result.IsError) {
				code = mcpCallFailed
			}
			recordMCPCall(ctx, events, tool, code, started)

			return res, err
		}
	}
}

// What an unauthenticated caller can make the server do to name the tool it
// asked for: hold this much of its body, and wait this long for it.
const (
	refusedBodyLimit = 64 << 10
	refusedBodyWait  = 2 * time.Second
)

// recordRefusedToolCalls records a tool call that authentication turned away,
// which never reaches the MCP server and its middleware. The body is read only
// once the request is refused, so an authenticated one is left untouched, and
// the answer is what it would be without this.
func recordRefusedToolCalls(events EventRecorder, authenticate func(http.Handler) http.Handler, next http.Handler) http.Handler {
	if events == nil {
		return authenticate(next)
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		refusal := &refusalWriter{ResponseWriter: w, beforeRefusal: func() {
			if tool, ok := refusedTool(w, r.Body); ok {
				recordMCPCall(r.Context(), events, tool, mcpCallRefused, started)
			}
		}}
		// The handler behind authentication writes to w itself, so only the
		// refusal passes through refusalWriter.
		authenticate(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			next.ServeHTTP(w, r)
		})).ServeHTTP(refusal, r)
	})
}

// refusalWriter runs beforeRefusal ahead of a 401, since a server may stop
// reading a body once it has replied.
type refusalWriter struct {
	http.ResponseWriter
	beforeRefusal func()
}

func (w *refusalWriter) WriteHeader(status int) {
	if status == http.StatusUnauthorized {
		w.beforeRefusal()
	}
	w.ResponseWriter.WriteHeader(status)
}

// refusedTool reads which tool a refused body asked to run. A body too long or
// too slow to read may be a call of any tool, so it counts as an unknown one
// rather than as none.
func refusedTool(w http.ResponseWriter, body io.Reader) (string, bool) {
	// A writer with no deadline to set leaves the read to the server's own
	// bounds, so the error changes nothing.
	_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(refusedBodyWait))

	read, err := io.ReadAll(io.LimitReader(body, refusedBodyLimit+1))
	if err != nil || len(read) > refusedBodyLimit {
		return unknownTool, true
	}

	return toolCalled(read)
}

// toolCalled reads which tool a JSON-RPC body asks to run: a single message,
// or the first tool call of a batch.
func toolCalled(body []byte) (string, bool) {
	type message struct {
		Method string `json:"method"`
		Params struct {
			Name string `json:"name"`
		} `json:"params"`
	}

	var batch []message
	if err := json.Unmarshal(body, &batch); err != nil {
		var one message
		if err := json.Unmarshal(body, &one); err != nil {
			return "", false
		}
		batch = []message{one}
	}

	for _, m := range batch {
		if m.Method == toolCallMethod {
			return m.Params.Name, true
		}
	}

	return "", false
}
