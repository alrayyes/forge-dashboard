package api

import (
	"context"
	"net/http"
	"regexp"
	"strconv"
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
// names, and the pull request. repo is empty, and number 0, unless the
// delivery's signature was good and the delivery is kept.
type deliveryRecord func(code, repo string, number int)

// recordedDelivery returns the writer to answer r's delivery with and what
// records it, once answered. The event keeps the method and status, the forge,
// the shaped event name and delivery id, and the request id of the answer:
// never the path, a signature or anything of the body but the repository's
// name and the pull request's number. It stands for the request, so no request event is recorded beside it.
func recordedDelivery(w http.ResponseWriter, r *http.Request, events EventRecorder, forge dashboard.Forge, id, event string) (http.ResponseWriter, deliveryRecord) {
	if events == nil {
		return w, func(string, string, int) {}
	}

	start := time.Now()
	answer := &statusRecorder{ResponseWriter: w, status: http.StatusOK}

	return answer, func(code, repo string, number int) {
		attrs := map[string]string{"forge": string(forge)}
		if deliveryEventName.MatchString(event) {
			attrs["event"] = event
		}
		if deliveryIDShape.MatchString(id) {
			attrs["delivery"] = id
		}
		if repo != "" {
			attrs["repo"] = repo
			if number > 0 {
				attrs["number"] = strconv.Itoa(number)
			}
		}
		if requestID := w.Header().Get(requestIDHeader); requestID != "" {
			attrs["request_id"] = requestID
		}

		severity := serverevent.SeverityWarn
		switch code {
		case deliveryAccepted, deliveryNoDashboard, deliveryOtherInstance:
			severity = serverevent.SeverityInfo
		}

		markOwnEvent(r.Context())

		// The recorder is a buffer that never blocks and never fails.
		_ = events.Record(context.WithoutCancel(r.Context()), serverevent.Event{
			Type: serverevent.TypeWebhook, Severity: severity, Subject: deliverySubject,
			Method: knownMethod(r.Method), Status: answer.status,
			DurationMS: time.Since(start).Milliseconds(), Code: code, Attrs: attrs,
		})
	}
}
