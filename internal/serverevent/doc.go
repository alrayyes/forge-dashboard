// Package serverevent keeps a small, bounded log of what the server did, so
// that when something is slow, stale or refused for a moment, the owner (or an
// agent working for them) can read what happened at that time instead of
// guessing.
//
// Everything stored has a fixed field, chosen by the code that records it.
// There is no free-text message, so there is nothing to redact: a bearer
// token, a webhook secret, an email address or a query string can only get in
// through a field, and each field names what it holds.
package serverevent
