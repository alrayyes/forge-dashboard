package push

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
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

// Send implements Sender.
func (w WebPush) Send(ctx context.Context, to Subscription, payload []byte, keys VAPID) error {
	client := w.Client
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	resp, err := webpush.SendNotificationWithContext(ctx, payload, &webpush.Subscription{
		Endpoint: to.Endpoint, Keys: webpush.Keys{P256dh: to.P256dh, Auth: to.Auth},
	}, &webpush.Options{
		HTTPClient: client, Subscriber: w.Subject, VAPIDPublicKey: keys.Public, VAPIDPrivateKey: keys.Private,
		TTL: pushTTL, Urgency: webpush.UrgencyHigh,
	})
	if err != nil {
		return fmt.Errorf("push: send: %w", err)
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
