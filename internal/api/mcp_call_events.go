package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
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

// recordMCPCall stores one tool call: which tool, how it ended and who made
// it. Arguments and results are never kept.
func recordMCPCall(ctx context.Context, events EventRecorder, tool, code string, started time.Time) {
	if _, served := mcpToolOperations[tool]; !served {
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

// recordRefusedToolCalls records a tool call that authentication turned away,
// which never reaches the MCP server and its middleware. protected is the
// authenticated handler, and it answers exactly as it would without this.
func recordRefusedToolCalls(events EventRecorder, protected http.Handler) http.Handler {
	if events == nil {
		return protected
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		// Read before the answer goes out, since a server may stop reading a
		// body once it has replied. limitRequestBody bounds it, and what was
		// read is put back for the handler, along with any read error.
		original := r.Body
		body, _ := io.ReadAll(original)
		r.Body = struct {
			io.Reader
			io.Closer
		}{io.MultiReader(bytes.NewReader(body), original), original}

		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		protected.ServeHTTP(rec, r)

		if rec.status != http.StatusUnauthorized {
			return
		}
		if tool, ok := toolCalled(body); ok {
			recordMCPCall(r.Context(), events, tool, mcpCallRefused, started)
		}
	})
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
