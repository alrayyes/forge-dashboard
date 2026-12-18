package main

import (
	"context"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// heldRefreshEvents keeps the webhook refreshes a spent budget holds back as a
// webhook server event.
type heldRefreshEvents struct {
	sink serverevent.Sink
}

// RecordHeldRefresh records h. A sink that refuses it loses the event.
func (r heldRefreshEvents) RecordHeldRefresh(ctx context.Context, h dashboard.HeldRefresh) {
	_ = r.sink.Record(ctx, serverevent.Event{
		At: h.At, Type: serverevent.TypeWebhook, Severity: serverevent.SeverityWarn, Subject: "refresh", Code: "held",
		Attrs: map[string]string{
			"forge": string(h.Forge), "repo": h.Repo, "resetsAt": h.ResetsAt.UTC().Format(time.RFC3339),
			"limit": strconv.Itoa(h.Limit), "remaining": strconv.Itoa(h.Remaining),
		},
	})
}
