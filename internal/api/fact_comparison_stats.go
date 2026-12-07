package api

import "net/http"

// handleWebhookFactStats serves how reads compared with webhook facts. The body
// matches components.schemas.WebhookFactStats and is the MCP
// get_webhook_fact_stats tool's too. It reads memory only: it never warms the
// board up, which would read the forges. An instance has one user, so every
// comparison is the caller's own.
func handleWebhookFactStats(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, deps.Service.FactReport())
	}
}
