package api

import (
	"context"
	"net/http"
	"regexp"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// What became of a webhook delivery, as the code of its event.
const (
	deliveryAccepted         = "accepted"
	deliveryNoDashboard      = "ignored_no_dashboard"
	deliveryOtherInstance    = "ignored_other_instance"
	deliveryUnknownToken     = "unknown_token"
	deliveryLookupFailed     = "lookup_failed"
	deliveryUnreadable       = "unreadable"
	deliveryRefusedSignature = "refused_signature"
	deliveryFailed           = "failed"
)

// deliverySubject is what every webhook event is about.
const deliverySubject = "delivery"

// The headers naming a delivery aren't covered by its signature, so only a
// value of these shapes is kept.
var (
	deliveryEventName = regexp.MustCompile(`^[a-z0-9_]{1,64}$`)
	deliveryIDShape   = regexp.MustCompile(`^[A-Za-z0-9-]{1,64}$`)
)

// deliveryRecord records what became of one delivery, with the repository it
// names. repo is empty unless the delivery's signature was good and the
// delivery is kept.
type deliveryRecord func(code, repo string)

// recordedDelivery returns what records r's delivery. It keeps the forge, the
// shaped event name and delivery id, and the request id of the answer: never
// the path, a signature or anything of the body but the repository's name.
func recordedDelivery(w http.ResponseWriter, r *http.Request, events EventRecorder, forge dashboard.Forge, id, event string) deliveryRecord {
	if events == nil {
		return func(string, string) {}
	}

	start := time.Now()

	return func(code, repo string) {
		attrs := map[string]string{"forge": string(forge)}
		if deliveryEventName.MatchString(event) {
			attrs["event"] = event
		}
		if deliveryIDShape.MatchString(id) {
			attrs["delivery"] = id
		}
		if repo != "" {
			attrs["repo"] = repo
		}
		if requestID := w.Header().Get(requestIDHeader); requestID != "" {
			attrs["request_id"] = requestID
		}

		severity := serverevent.SeverityWarn
		switch code {
		case deliveryAccepted, deliveryNoDashboard, deliveryOtherInstance:
			severity = serverevent.SeverityInfo
		}

		// The recorder is a buffer that never blocks and never fails.
		_ = events.Record(context.WithoutCancel(r.Context()), serverevent.Event{
			Type: serverevent.TypeWebhook, Severity: severity, Subject: deliverySubject,
			DurationMS: time.Since(start).Milliseconds(), Code: code, Attrs: attrs,
		})
	}
}
