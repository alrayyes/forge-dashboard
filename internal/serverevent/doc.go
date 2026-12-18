// Package serverevent keeps a small, bounded log of what the server did, so
// that when something is slow, stale or refused for a moment, the owner (or an
// agent working for them) can read what happened at that time instead of
// guessing.
//
// Everything stored has a field, chosen by the code that records it. There is
// no free-text message. A kind of event that needs more than the fixed fields
// names its extra facts in Attrs: a small, bounded set of keys the recorder
// picks. A value is a word, a number, or text the recorder scrubbed of every
// address first; the one address kept is a sign-in callback's issuer, and only
// when it is a plain web address. A bearer token, a webhook secret or a query string can only
// get in through a field the recorder filled on purpose.
package serverevent
