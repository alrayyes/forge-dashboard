package dashboard

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"net"
	"syscall"
	"time"
)

// FailedRequest matches components.schemas.ForgeFailure.request: what was
// being asked when a refresh failed (#4977).
type FailedRequest string

const (
	// FailedRequestListing is the read of which repositories the forge has.
	FailedRequestListing FailedRequest = "listing"
	// FailedRequestQuerying is the read of the repositories themselves.
	FailedRequestQuerying FailedRequest = "querying"
	// FailedRequestRefresh is the whole refresh, when no single request is
	// known: a deadline, or a pass that did not ask.
	FailedRequestRefresh FailedRequest = "refresh"
)

// Fault matches components.schemas.ForgeFailure.fault: how a request that got
// no response came to none. It is one of these words and never the error's own
// text, so no address or URL can ride along (#4977).
type Fault string

const (
	// FaultTimeout is no answer in time.
	FaultTimeout Fault = "timeout"
	// FaultDNS is a name that did not resolve.
	FaultDNS Fault = "dns"
	// FaultRefused is nothing listening.
	FaultRefused Fault = "refused"
	// FaultReset is a connection dropped by the peer.
	FaultReset Fault = "reset"
	// FaultTLS is a failed secure handshake.
	FaultTLS Fault = "tls"
	// FaultResources is this host running out of handles, memory, buffers or
	// local ports.
	FaultResources Fault = "resources"
)

// RequestFailure is what a Source knows about its failed refresh beyond the
// health: which request failed, and for a request with no response, how.
type RequestFailure struct {
	Request FailedRequest
	Fault   Fault
}

// FailedBy is res with the request that failed and the fault read from err. It
// reads err's class, never its text.
func (res Result) FailedBy(request FailedRequest, err error) Result {
	fault := FaultOf(err)
	if clientErr, ok := errors.AsType[*ClientError](err); ok && clientErr.Fault != "" {
		fault = clientErr.Fault
	}
	res.Failed = &RequestFailure{Request: request, Fault: fault}

	return res
}

// FaultOf classifies a transport error, empty when none of the faults can be
// told. Call it on the error as the transport returned it: once it is
// flattened to text there is nothing left to read. The order goes from the
// cause nearest the host to the vaguest: a lookup that timed out is a dns
// fault, not a timeout.
func FaultOf(err error) Fault {
	if err == nil {
		return ""
	}
	for _, rule := range faultRules {
		if rule.matches(err) {
			return rule.fault
		}
	}

	return ""
}

// Undecodable reports whether err is a decoder rejecting the bytes it was
// given, as opposed to never getting them.
func Undecodable(err error) bool {
	if _, ok := errors.AsType[*json.SyntaxError](err); ok {
		return true
	}
	if _, ok := errors.AsType[*json.UnmarshalTypeError](err); ok {
		return true
	}
	_, ok := errors.AsType[*time.ParseError](err)

	return ok
}

type faultRule struct {
	fault   Fault
	matches func(error) bool
}

var faultRules = []faultRule{
	{FaultResources, isErrno(syscall.EMFILE, syscall.ENFILE, syscall.ENOMEM, syscall.ENOBUFS, syscall.EADDRNOTAVAIL)},
	{FaultDNS, func(err error) bool {
		_, ok := errors.AsType[*net.DNSError](err)

		return ok
	}},
	{FaultTLS, isTLS},
	{FaultRefused, isErrno(syscall.ECONNREFUSED)},
	{FaultReset, func(err error) bool {
		return isErrno(syscall.ECONNRESET, syscall.EPIPE, syscall.ECONNABORTED)(err) ||
			errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)
	}},
	{FaultTimeout, func(err error) bool {
		if errors.Is(err, context.DeadlineExceeded) {
			return true
		}
		netErr, ok := errors.AsType[net.Error](err)

		return ok && netErr.Timeout()
	}},
}

func isErrno(numbers ...syscall.Errno) func(error) bool {
	return func(err error) bool {
		for _, n := range numbers {
			if errors.Is(err, n) {
				return true
			}
		}

		return false
	}
}

func isTLS(err error) bool {
	if _, ok := errors.AsType[x509.UnknownAuthorityError](err); ok {
		return true
	}
	if _, ok := errors.AsType[x509.HostnameError](err); ok {
		return true
	}
	if _, ok := errors.AsType[x509.CertificateInvalidError](err); ok {
		return true
	}
	if _, ok := errors.AsType[*tls.CertificateVerificationError](err); ok {
		return true
	}
	if _, ok := errors.AsType[tls.RecordHeaderError](err); ok {
		return true
	}
	_, ok := errors.AsType[*tls.AlertError](err)

	return ok
}
