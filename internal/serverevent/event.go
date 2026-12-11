package serverevent

import (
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
}

// clip cuts s to at most MaxFieldLength bytes without splitting a character.
func clip(s string) string {
	if len(s) <= MaxFieldLength {
		return s
	}
	s = s[:MaxFieldLength]
	for !utf8.ValidString(s) {
		s = s[:len(s)-1]
	}

	return s
}
