package push

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"syscall"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
)

// GenerateVAPID makes a fresh key pair.
func GenerateVAPID() (VAPID, error) {
	private, public, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		return VAPID{}, fmt.Errorf("push: generate keys: %w", err)
	}

	return VAPID{Public: public, Private: private}, nil
}

// WebPush is the Sender that speaks to a push service over HTTPS.
type WebPush struct {
	// Subject tells the push service who runs this server: an https URL or a
	// mailto address.
	Subject string
	Client  *http.Client
}

// pushTTL is how long a push service holds a message for a device that is
// offline. A stale "main is red" is worse than none.
const pushTTL = int(time.Hour / time.Second)

// errRefused is a push service turning a send down for a reason other than a
// gone subscription.
var errRefused = errors.New("push: the push service refused it")

// defaultClient only dials public addresses.
var defaultClient = NewClient(PublicOnly)

// NewClient is an HTTP client that connects only to addresses allow accepts.
// The check runs on the address about to be dialled, after DNS, so a name that
// resolves inside the network, or changes its answer between lookups, is
// refused too. It never follows a redirect and never uses a proxy: a
// subscription's endpoint is whatever a browser session sent, so it can't be
// trusted to stay on the public internet.
func NewClient(allow func(net.IP) bool) *http.Client {
	dialer := &net.Dialer{
		Timeout: 10 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return errNotPublic
			}
			if ip := net.ParseIP(host); ip == nil || !allow(ip) {
				return errNotPublic
			}

			return nil
		},
	}

	return &http.Client{
		Timeout:       15 * time.Second,
		Transport:     &http.Transport{DialContext: dialer.DialContext, Proxy: nil, ForceAttemptHTTP2: true, TLSHandshakeTimeout: 10 * time.Second},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

var errNotPublic = errors.New("address is not a public one")

// carrierNAT is 100.64.0.0/10, which IsPrivate leaves out.
var carrierNAT = &net.IPNet{IP: net.IPv4(100, 64, 0, 0), Mask: net.CIDRMask(10, 32)}

// PublicOnly says whether ip is a routable address on the public internet:
// not loopback, private, link-local (which holds cloud metadata services),
// carrier-grade NAT, multicast or unspecified.
func PublicOnly(ip net.IP) bool {
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}

	return ip.IsGlobalUnicast() && !ip.IsPrivate() && !carrierNAT.Contains(ip)
}

// sendError says which push service failed and why, without the endpoint: its
// path names the device, and a library error carries the whole URL.
func sendError(endpoint string, err error) error {
	if ue, ok := errors.AsType[*url.Error](err); ok {
		err = ue.Err
	}

	return fmt.Errorf("push: send to %s: %w", hostOf(endpoint), err)
}

// Send implements Sender.
func (w WebPush) Send(ctx context.Context, to Subscription, payload []byte, keys VAPID) error {
	client := w.Client
	if client == nil {
		client = defaultClient
	}
	resp, err := webpush.SendNotificationWithContext(ctx, payload, &webpush.Subscription{
		Endpoint: to.Endpoint, Keys: webpush.Keys{P256dh: to.P256dh, Auth: to.Auth},
	}, &webpush.Options{
		HTTPClient: client, Subscriber: w.Subject, VAPIDPublicKey: keys.Public, VAPIDPrivateKey: keys.Private,
		TTL: pushTTL, Urgency: webpush.UrgencyHigh,
	})
	if err != nil {
		return sendError(to.Endpoint, err)
	}
	defer func() { _ = resp.Body.Close() }()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	switch {
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
		return ErrGone
	case resp.StatusCode < 200 || resp.StatusCode > 299:
		return fmt.Errorf("%w: %d", errRefused, resp.StatusCode)
	}

	return nil
}
