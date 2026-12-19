package api

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// EventReader reads back what the server did.
type EventReader interface {
	Read(ctx context.Context, q serverevent.Query) (serverevent.Page, error)
	Facets(ctx context.Context, q serverevent.Query) (serverevent.Facets, error)
}

// serverEventsPattern is the route, named so the access log can leave its own
// successful reads out of the events.
const serverEventsPattern = "GET /api/v1/server-events"

// eventTimeLayout is RFC 3339 to the millisecond, which is what an event keeps.
const eventTimeLayout = "2006-01-02T15:04:05.000Z07:00"

type serverEventBody struct {
	ID         int64             `json:"id"`
	At         string            `json:"at"`
	Type       string            `json:"type"`
	Severity   string            `json:"severity"`
	Subject    string            `json:"subject,omitempty"`
	Method     string            `json:"method,omitempty"`
	Status     int               `json:"status,omitempty"`
	DurationMS int64             `json:"durationMs,omitempty"`
	Code       string            `json:"code,omitempty"`
	Actor      string            `json:"actor,omitempty"`
	Attrs      map[string]string `json:"attrs,omitempty"`
}

type serverEventPage struct {
	Events     []serverEventBody `json:"events"`
	Cut        bool              `json:"cut"`
	Earliest   string            `json:"earliest,omitempty"`
	NextBefore string            `json:"nextBefore,omitempty"`
}

// serverEventFilter is what a read asks for, as its caller wrote it.
type serverEventFilter struct {
	Type        string   `json:"type,omitempty" jsonschema:"request, stream, forge_call, mcp_call, webhook, scheduled_merge, automation, system, degraded or auth"`
	Subject     []string `json:"subject,omitempty" jsonschema:"keep events about any of these"`
	MinSeverity string   `json:"minSeverity,omitempty" jsonschema:"info, warn or error: that severity or worse"`
	Repo        string   `json:"repo,omitempty" jsonschema:"keep events naming this repository, as owner/repo: the whole name, in any case, on either forge"`
	Number      *int     `json:"number,omitempty" jsonschema:"of repo's events, keep those naming this pull request or issue; needs repo"`
	Branch      string   `json:"branch,omitempty" jsonschema:"of repo's events, keep those naming this branch, as written; needs repo"`
	Initiator   []string `json:"initiator,omitempty" jsonschema:"keep events caused by any of these initiators, or none for an event with no initiator; the tool description lists them; not with type request"`
	Since       string   `json:"since,omitempty" jsonschema:"RFC 3339 time"`
	Until       string   `json:"until,omitempty" jsonschema:"RFC 3339 time"`
	Limit       *int     `json:"limit,omitempty" jsonschema:"page size, at least 1"`
	Before      string   `json:"before,omitempty" jsonschema:"the nextBefore of an earlier page"`
}

var severityNames = []string{"info", "warn", "error"}

// The reasons a read is refused. Each names the parameter, and is safe to show.
var (
	errEventType     = errors.New("type: not one of request, stream, forge_call, mcp_call, webhook, scheduled_merge, automation, system, degraded or auth")
	errEventSeverity = errors.New("minSeverity: not one of info, warn or error")
	errEventTime     = errors.New("not an RFC 3339 time")
	errEventLimit    = errors.New("limit: not a number of at least 1")
	errEventCursor   = errors.New("before: not a cursor from an earlier page")
	errEventRepo     = errors.New("repo: not an owner/repo name")
	errEventNumber   = errors.New("number: not a number of at least 1")
	errEventNoRepo   = errors.New("number: needs repo")
	errEventBranch   = errors.New("branch: needs repo")

	errEventInitiator        = fmt.Errorf("initiator: not one of %s", initiatorList())
	errEventInitiatorRequest = errors.New("initiator: request events record none")
)

// query checks the filter and turns it into the store's. An error names the
// parameter that is wrong, and is safe to show.
func (f serverEventFilter) query() (serverevent.Query, error) {
	q := serverevent.Query{Type: serverevent.Type(f.Type), Subjects: f.Subject}

	switch q.Type {
	case "", serverevent.TypeRequest, serverevent.TypeStream, serverevent.TypeForgeCall, serverevent.TypeMCPCall, serverevent.TypeWebhook,
		serverevent.TypeScheduledMerge, serverevent.TypeAutomation, serverevent.TypeSystem, serverevent.TypeDegraded, serverevent.TypeAuth:
	default:
		return q, errEventType
	}
	switch f.MinSeverity {
	case "", "info":
	case "warn":
		q.MinSeverity = serverevent.SeverityWarn
	case "error":
		q.MinSeverity = serverevent.SeverityError
	default:
		return q, errEventSeverity
	}
	for name, p := range map[string]struct {
		raw  string
		into *time.Time
	}{"since": {f.Since, &q.Since}, "until": {f.Until, &q.Until}} {
		if p.raw == "" {
			continue
		}
		t, err := time.Parse(time.RFC3339, p.raw)
		if err != nil {
			return q, fmt.Errorf("%s: %w", name, errEventTime)
		}
		*p.into = t
	}
	if f.Limit != nil {
		if *f.Limit < 1 {
			return q, errEventLimit
		}
		q.Limit = *f.Limit
	}
	if err := f.named(&q); err != nil {
		return q, err
	}
	if err := f.initiators(&q); err != nil {
		return q, err
	}
	if f.Before != "" {
		cursor, err := decodeEventCursor(f.Before)
		if err != nil {
			return q, err
		}
		q.Before = &cursor
	}

	return q, nil
}

// named checks repo and number, and puts them on q.
func (f serverEventFilter) named(q *serverevent.Query) error {
	if f.Repo != "" && !eventRepoName(f.Repo) {
		return errEventRepo
	}
	q.Repo = f.Repo
	if f.Branch != "" {
		if q.Repo == "" {
			return errEventBranch
		}
		q.Branch = f.Branch
	}
	if f.Number == nil {
		return nil
	}
	if *f.Number < 1 {
		return errEventNumber
	}
	if q.Repo == "" {
		return errEventNoRepo
	}
	q.Number = *f.Number

	return nil
}

// initiatorList reads the accepted initiators as "a, b or c".
func initiatorList() string {
	v := serverevent.InitiatorValues()

	return strings.Join(v[:len(v)-1], ", ") + " or " + v[len(v)-1]
}

// initiators checks initiator and puts it on q. A request event records no
// initiator, so asking for one on type request is refused, not silently empty.
func (f serverEventFilter) initiators(q *serverevent.Query) error {
	if len(f.Initiator) == 0 {
		// Nil and empty both mean no filter; an empty value in a query is a
		// one-element slice holding "", which the loop refuses.
		return nil
	}
	known := serverevent.InitiatorValues()
	for _, v := range f.Initiator {
		if !slices.Contains(known, v) {
			return errEventInitiator
		}
	}
	if q.Type == serverevent.TypeRequest {
		return errEventInitiatorRequest
	}
	q.Initiators = f.Initiator

	return nil
}

func encodeEventCursor(c serverevent.Cursor) string {
	return base64.RawURLEncoding.EncodeToString(fmt.Appendf(nil, "%d:%d", c.At.UnixMilli(), c.ID))
}

func decodeEventCursor(s string) (serverevent.Cursor, error) {
	raw, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return serverevent.Cursor{}, errEventCursor
	}
	ms, id, ok := strings.Cut(string(raw), ":")
	at, atErr := strconv.ParseInt(ms, 10, 64)
	n, idErr := strconv.ParseInt(id, 10, 64)
	if !ok || atErr != nil || idErr != nil {
		return serverevent.Cursor{}, errEventCursor
	}

	return serverevent.Cursor{At: time.UnixMilli(at), ID: n}, nil
}

func readServerEvents(ctx context.Context, deps Deps, q serverevent.Query) (serverEventPage, error) {
	res := serverEventPage{Events: []serverEventBody{}}
	if deps.ServerEventLog == nil {
		return res, nil
	}
	page, err := deps.ServerEventLog.Read(ctx, q)
	if err != nil {
		return res, fmt.Errorf("read server events: %w", err)
	}

	for _, e := range page.Events {
		res.Events = append(res.Events, serverEventBody{
			ID: e.ID, At: e.At.UTC().Format(eventTimeLayout), Type: string(e.Type),
			Severity: severityNames[min(max(e.Severity, serverevent.SeverityInfo), serverevent.SeverityError)],
			Subject:  e.Subject, Method: e.Method, Status: e.Status, DurationMS: e.DurationMS,
			Code: e.Code, Actor: e.Actor, Attrs: withoutPrivateHost(e.Attrs),
		})
	}
	res.Cut = page.Cut
	if !page.Earliest.IsZero() {
		res.Earliest = page.Earliest.UTC().Format(eventTimeLayout)
	}
	if page.More && len(page.Events) > 0 {
		res.NextBefore = encodeEventCursor(page.Events[0].Cursor())
	}

	return res, nil
}

func serverEventFilterFrom(params url.Values) (serverEventFilter, error) {
	f := serverEventFilter{
		Type: params.Get("type"), Subject: params["subject"], MinSeverity: params.Get("minSeverity"),
		Repo: params.Get("repo"), Branch: params.Get("branch"), Initiator: params["initiator"], Since: params.Get("since"), Until: params.Get("until"), Before: params.Get("before"),
	}
	if raw := params.Get("limit"); raw != "" {
		// Out of range comes back as the nearest int, which the cap then cuts.
		n, err := strconv.Atoi(raw)
		if err != nil && !errors.Is(err, strconv.ErrRange) {
			return f, errEventLimit
		}
		f.Limit = &n
	}
	if raw := params.Get("number"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil {
			return f, errEventNumber
		}
		f.Number = &n
	}

	return f, nil
}

// handleServerEvents serves one page of what the server did. An instance has
// one user, so whoever is signed in owns every event.
func handleServerEvents(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		filter, err := serverEventFilterFrom(r.URL.Query())
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody(err.Error()))

			return
		}
		q, err := filter.query()
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody(err.Error()))

			return
		}
		res, err := readServerEvents(r.Context(), deps, q)
		if err != nil {
			slog.ErrorContext(r.Context(), "server events: read failed", "error", err)
			writeJSON(w, http.StatusInternalServerError, errorBody("couldn't read the server events"))

			return
		}

		writeJSON(w, http.StatusOK, res)
	}
}

// initiatorToolText is the tool description's sentence about initiator.
func initiatorToolText() string {
	v := serverevent.InitiatorValues()

	return "initiator keeps the events caused by any of " + strings.Join(v[:len(v)-1], ", ") +
		", or, as " + serverevent.InitiatorNone + ", those with no initiator, such as a refresh " +
		"or a token renewal. It can be given several times, and is refused with type request."
}

// addServerEventsTool registers get_server_events, the MCP read of the same
// page the API serves.
func addServerEventsTool(server *mcp.Server, deps Deps) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "get_server_events",
		Description: "List what this server did: requests it answered, calls it made to a " +
			"forge, MCP tools agents called and live dashboard streams, oldest first, newest " +
			"page first. A stream event says opened, then why it ended: client_gone, " +
			"restarting, write_failed or closed. An mcp_call names the tool " +
			"and says done, failed or refused, never an argument or a result. " +
			"Filter by type, subject, minSeverity, since and until; page " +
			"back with before=nextBefore. repo keeps the webhook, forge_call, request, " +
			"automation and scheduled_merge events naming that repository (owner/repo, " +
			"the whole name, any case, either forge), and number, with repo, those of " +
			"one pull request or issue, and branch, with repo, those of one branch. " + initiatorToolText() + " cut says the answer is not all that was asked for. " +
			"Read-only, served from this app's own store, and it costs no forge budget. " +
			"A webhook event is one delivery and what became of it, never its payload, " +
			"or, with subject hook, a webhook the server couldn't check, create or update, " +
			"or storage it couldn't use while maintaining hooks. " +
			"A scheduled_merge event is a change to a merge a forge holds: code " +
			"scheduled, pushed, cancelled, merged, left (no longer open, including " +
			"a merge only a refresh saw) or " +
			"not_merged, a warn for checks passed and no merge after a few minutes. " +
			"An automation event is what was decided about auto-merge, a queued action " +
			"or a merge stack: armed, cleared, not done, stopped or not saved. " +
			"A system event is the server starting or stopping, with its version, or, with subject " +
			"branch_status, a default branch's status changing (changed: from, to, source webhook, poll or " +
			"refresh) or a read dropped for a newer one (discarded, with both times); never check output. " +
			"A degraded " +
			"event is a part a dashboard answer went without, never the error's text. " +
			"An auth event is one step of signing in or setup and its outcome, never a code or token; " +
			"repeats of a failure are coalesced.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input serverEventFilter) (*mcp.CallToolResult, serverEventPage, error) {
		q, err := input.query()
		if err != nil {
			return nil, serverEventPage{}, err
		}
		res, err := readServerEvents(ctx, deps, q)

		return nil, res, err
	})
}
