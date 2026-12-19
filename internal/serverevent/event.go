package serverevent

import (
	"errors"
	"maps"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// Type says which part of the server an event came from.
type Type string

// The kinds of event the server records.
const (
	// TypeRequest is one request the server answered.
	TypeRequest Type = "request"
	// TypeStream is a live stream opening or closing.
	TypeStream Type = "stream"
	// TypeForgeCall is one call the server made to a forge.
	TypeForgeCall Type = "forge_call"
	// TypeMCPCall is one call an agent made to the MCP server.
	TypeMCPCall Type = "mcp_call"
	// TypeWebhook is one webhook delivery and what became of it.
	TypeWebhook Type = "webhook"
	// TypeScheduledMerge is one change the server saw to a merge a forge holds.
	TypeScheduledMerge Type = "scheduled_merge"
	// TypeBranchStatus is a change to a default branch's status, or a read of
	// it that was dropped for being older than the row (#7919).
	TypeBranchStatus Type = "branch_status"
	// TypeAutomation is what was decided about an automation, short of a write
	// to a forge: by the server, or on a user's request to arm, cancel or
	// queue.
	TypeAutomation Type = "automation"
	// TypeSystem is the server itself starting or stopping.
	TypeSystem Type = "system"
	// TypeDegraded is a part an answer had to go without.
	TypeDegraded Type = "degraded"
	// TypeAuth is a step of signing in or of setting the server up.
	TypeAuth Type = "auth"
)

// Severity ranks an event so a read can ask for "warn or worse".
type Severity int

// The severities, in order.
const (
	SeverityInfo Severity = iota
	SeverityWarn
	SeverityError
)

// MaxFieldLength bounds every text field, so a row stays small whatever the
// recorder passes in.
const MaxFieldLength = 200

// Event is one thing the server did. Every field is fixed in meaning; none
// holds free text.
type Event struct {
	// ID is set by the store when an event is read.
	ID       int64
	At       time.Time
	Type     Type
	Severity Severity
	// Subject is what the event was about: a route pattern, never the raw
	// path or query string; a forge and operation; a tool name; "stream".
	Subject string
	Method  string
	// Status is an HTTP status, or 0 when the event has none.
	Status     int
	DurationMS int64
	// Code is a stable code for the outcome ("refused", "rate_limited",
	// "client_gone"), never a message.
	Code string
	// Actor is the account that acted, or "anonymous".
	Actor string
	// Attrs are the facts a kind of event needs beyond the fields above: a
	// forge call names its forge, credential and error kind here. The
	// recorder picks every key, and a value is a fixed word or a number, or
	// text the recorder scrubbed itself, bar a sign-in's issuer. At most MaxAttrs are kept, each key
	// and value clipped like any other field.
	Attrs map[string]string
}

// MaxAttrs is the most attributes one event keeps.
const MaxAttrs = 12

// clipAttrs returns attrs cut to MaxAttrs entries, smallest keys first so
// the same event always keeps the same ones, each key and value clipped.
func clipAttrs(attrs map[string]string) map[string]string {
	if len(attrs) == 0 {
		return nil
	}
	keys := slices.Sorted(maps.Keys(attrs))
	keys = keys[:min(len(keys), MaxAttrs)]
	out := make(map[string]string, len(keys))
	for _, k := range keys {
		out[clip(k)] = clip(attrs[k])
	}

	return out
}

// clip cuts s to at most MaxFieldLength bytes without splitting a character.
// Bytes that aren't valid UTF-8 are replaced first, so the stored text is
// always valid.
func clip(s string) string {
	s = strings.ToValidUTF8(s, "\uFFFD")
	if len(s) <= MaxFieldLength {
		return s
	}
	cut := MaxFieldLength
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}

	return s[:cut]
}

// ErrType is what Record returns for a type that isn't one of the constants.
var ErrType = errors.New("serverevent: unknown event type")

func (t Type) valid() bool {
	switch t {
	case TypeRequest, TypeStream, TypeForgeCall, TypeMCPCall, TypeWebhook, TypeScheduledMerge, TypeBranchStatus, TypeAutomation, TypeSystem, TypeDegraded, TypeAuth:
		return true
	}

	return false
}
