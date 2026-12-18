package main

import (
	"context"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// heldRefreshEvents keeps the webhook refreshes that are held back or fail as
// webhook server events.
type heldRefreshEvents struct {
	sink serverevent.Sink
}

// RecordHeldRefresh records h. A sink that refuses it loses the event.
func (r heldRefreshEvents) RecordHeldRefresh(ctx context.Context, h dashboard.HeldRefresh) {
	code, attrs := "failed", map[string]string{"forge": string(h.Forge), "repo": h.Repo}
	if !h.Failed {
		code = "held"
		attrs["resetsAt"] = h.ResetsAt.UTC().Format(time.RFC3339)
		attrs["limit"], attrs["remaining"] = strconv.Itoa(h.Limit), strconv.Itoa(h.Remaining)
	}
	_ = r.sink.Record(ctx, serverevent.Event{
		At: h.At, Type: serverevent.TypeWebhook, Severity: serverevent.SeverityWarn, Subject: "refresh", Code: code, Attrs: attrs,
	})
}
