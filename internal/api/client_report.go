package api

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// maxClientReportBody caps what a report may send. The page sends a line and a
// frame; anything near this size is not one.
const maxClientReportBody = 4 << 10

// Field limits, in characters, applied after masking. They match the spec's
// maxLength, so a page that follows the contract is never cut.
const (
	maxReportMessage = 300
	maxReportFrame   = 300
	maxReportRoute   = 200
	maxReportVersion = 64
)

// clientReportPath is where the page sends an exception it caught.
const clientReportPath = "/api/v1/client-errors"

// A client may send clientReportBurst reports at once, then one more every
// clientReportEvery. A page in an error loop is cut off quickly, and the
// page's own per-session limit sits below this.
const (
	clientReportBurst = 5
	clientReportEvery = 30 * time.Second
)

// refuseClientReport answers a report over its allowance with 429 and the
// seconds until the next one may come.
func refuseClientReport(w http.ResponseWriter, _ *http.Request, seconds int) {
	w.Header().Set("Retry-After", strconv.Itoa(seconds))
	writeJSON(w, http.StatusTooManyRequests, errorBody("too many error reports, try again in "+secondsText(seconds)))
}

// clientReport is components.schemas.ClientErrorReport in api/openapi.yaml.
type clientReport struct {
	Message    string `json:"message"`
	Frame      string `json:"frame"`
	Route      string `json:"route"`
	AppVersion string `json:"appVersion"`
	RequestID  string `json:"requestId"`
}

// handleClientReport logs one line for an exception the page caught, so a
// screenshot of the error page has a cause in the server's log (#8174). The
// page already cut the text down, but it is the browser's word: every field
// is masked, kept to one line and bounded here too. See POST
// /api/v1/client-errors in the OpenAPI spec.
func handleClientReport() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req clientReport
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxClientReportBody)).Decode(&req); err != nil {
			if _, tooBig := errors.AsType[*http.MaxBytesError](err); tooBig {
				writeJSON(w, http.StatusRequestEntityTooLarge, errorBody("the report is too large"))

				return
			}
			writeJSON(w, http.StatusBadRequest, errorBody("the body must be a JSON client error report"))

			return
		}

		message := reportText(req.Message, maxReportMessage)
		if message == "" {
			writeJSON(w, http.StatusBadRequest, errorBody("message is required"))

			return
		}

		attrs := []any{"message", message}
		for _, f := range []struct {
			key, value string
			limit      int
		}{
			{"frame", req.Frame, maxReportFrame},
			{"route", req.Route, maxReportRoute},
			{"app_version", req.AppVersion, maxReportVersion},
		} {
			if text := reportText(f.value, f.limit); text != "" {
				attrs = append(attrs, f.key, text)
			}
		}
		// The id of the answer that failed, when the page had one. It is the
		// same shape the dashboard issues, so anything else is dropped.
		if callerRequestID.MatchString(req.RequestID) {
			attrs = append(attrs, "failed_request_id", req.RequestID)
		}
		// The report's own id, to find its access line.
		attrs = append(attrs, "request_id", w.Header().Get(requestIDHeader))

		slog.WarnContext(r.Context(), "client exception", attrs...)
		w.WriteHeader(http.StatusNoContent)
	}
}

// reportText is s masked, on one line and cut to limit characters.
func reportText(s string, limit int) string {
	oneLine := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}

		return r
	}, s)
	text := strings.TrimSpace(maskLogText(oneLine))
	if utf8.RuneCountInString(text) <= limit {
		return text
	}

	return string([]rune(text)[:limit-1]) + "…"
}
