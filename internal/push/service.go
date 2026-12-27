// Package push sends web push notifications to the devices the owner turned
// them on for (#8043). It holds the rules (what is worth a message, what a
// message may say, when not to repeat one) and leaves the wire to a Sender and
// the storage to a Store.
package push

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"strings"
	"sync"
)

// ErrInvalidSubscription is what Subscribe answers for something a push service
// could never have issued.
var ErrInvalidSubscription = errors.New("push: not a push subscription")

// ErrUnknownDevice is what SendTest answers for an endpoint nobody subscribed.
var ErrUnknownDevice = errors.New("push: no such device")

// ErrGone is what a Sender answers when the push service says the subscription
// no longer exists (HTTP 404 or 410). The service then forgets it.
var ErrGone = errors.New("push: subscription is gone")

// Preferences is which events are worth a notification. One set is shared by
// every device.
type Preferences struct {
	// BranchRed is a default branch that stops passing.
	BranchRed bool `json:"branchRed"`
	// BranchGreen is a red default branch that passes again. It replaces the
	// red notification rather than adding a second one.
	BranchGreen bool `json:"branchGreen"`
	// ReviewRequested is a request for the owner's review.
	ReviewRequested bool `json:"reviewRequested"`
	// SecurityAlert is a new security alert.
	SecurityAlert bool `json:"securityAlert"`
	// RunHeld is a workflow run held until someone approves it.
	RunHeld bool `json:"runHeld"`
	// ScheduledRunFailed is a scheduled workflow run that starts failing.
	ScheduledRunFailed bool `json:"scheduledRunFailed"`
	// RunnerOffline is a self-hosted runner that goes offline.
	RunnerOffline bool `json:"runnerOffline"`
	// MirrorFailed is a push mirror that starts failing.
	MirrorFailed bool `json:"mirrorFailed"`
	// OwnChangesRequested is a review asking for changes on the owner's pull
	// request.
	OwnChangesRequested bool `json:"ownChangesRequested"`
	// OwnChecksFailed is checks failing on the owner's pull request.
	OwnChecksFailed bool `json:"ownChecksFailed"`
	// OwnConflict is a merge conflict on the owner's pull request.
	OwnConflict bool `json:"ownConflict"`
	// OwnDequeued is the owner's pull request leaving a merge queue without
	// merging.
	OwnDequeued bool `json:"ownDequeued"`
	// MentionedOrAssigned is a forge notification of a mention or an
	// assignment. A review request is ReviewRequested's.
	MentionedOrAssigned bool `json:"mentionedOrAssigned"`
	// DeploymentFailed is a deployment that fails.
	DeploymentFailed bool `json:"deploymentFailed"`
	// ActionsAllowanceLow is less than a fifth of an account's included GitHub
	// Actions use left.
	ActionsAllowanceLow bool `json:"actionsAllowanceLow"`
	// VulnerabilityReported is a vulnerability privately reported to a
	// repository.
	VulnerabilityReported bool `json:"vulnerabilityReported"`
	// AccessChanged is a new deploy key or collaborator, or a repository made
	// public.
	AccessChanged bool `json:"accessChanged"`
	// AccessTokenExpiring is an organization's access token about to expire.
	AccessTokenExpiring bool `json:"accessTokenExpiring"`
}

// DefaultPreferences is what the owner hears about until they choose: all but
// the green-again message, which is opt-in.
func DefaultPreferences() Preferences {
	return Preferences{
		BranchRed: true, ReviewRequested: true, SecurityAlert: true, RunHeld: true,
		ScheduledRunFailed: true, RunnerOffline: true, MirrorFailed: true,
		OwnChangesRequested: true, OwnChecksFailed: true, OwnConflict: true, OwnDequeued: true,
		MentionedOrAssigned: true,
		DeploymentFailed:    true,
		ActionsAllowanceLow: true, VulnerabilityReported: true,
		AccessChanged:       true,
		AccessTokenExpiring: true,
	}
}

// Subscription is one device's push subscription, as the browser hands it over.
type Subscription struct {
	Endpoint string
	P256dh   string
	Auth     string
}

// VAPID is the key pair that tells push services which server is sending.
type VAPID struct {
	Public  string
	Private string
}

// Payload is what a notification carries. The service worker shows it. It
// never holds a commit, pull request or alert title, since anyone can read a
// lock screen.
type Payload struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	// Tag makes a newer notification replace an older one with the same tag.
	Tag string `json:"tag"`
	// URL is what a tap opens, relative to the board.
	URL string `json:"url"`
}

// Config is what a page needs to offer the switch.
type Config struct {
	VAPIDPublicKey string
	Events         Preferences
}

// Store keeps what survives a restart.
type Store interface {
	// PushPreferences answers false until the owner has chosen.
	PushPreferences(ctx context.Context) (Preferences, bool, error)
	SavePushPreferences(ctx context.Context, p Preferences) error
	PushSubscriptions(ctx context.Context) ([]Subscription, error)
	// SavePushSubscription replaces an earlier one with the same endpoint.
	SavePushSubscription(ctx context.Context, s Subscription) error
	DeletePushSubscription(ctx context.Context, endpoint string) error
	PushVAPID(ctx context.Context) (VAPID, bool, error)
	// SavePushVAPIDIfAbsent keeps the first pair stored, so two starts that
	// race end up with one.
	SavePushVAPIDIfAbsent(ctx context.Context, k VAPID) error
}

// Sender delivers one encrypted payload to one subscription.
type Sender interface {
	Send(ctx context.Context, to Subscription, payload []byte, keys VAPID) error
}

// Service decides what to send and to whom.
type Service struct {
	store    Store
	sender   Sender
	generate func() (VAPID, error)

	keyMu sync.Mutex
	keys  *VAPID

	branches *branchWatch
	own      OwnLogins
}

// NewService builds a Service. generate makes a fresh VAPID pair, called once
// for the life of the database.
func NewService(store Store, sender Sender, generate func() (VAPID, error)) *Service {
	return &Service{store: store, sender: sender, generate: generate, branches: newBranchWatch()}
}

func (s *Service) vapid(ctx context.Context) (VAPID, error) {
	s.keyMu.Lock()
	defer s.keyMu.Unlock()
	if s.keys != nil {
		return *s.keys, nil
	}
	k, ok, err := s.store.PushVAPID(ctx)
	if err != nil {
		return VAPID{}, fmt.Errorf("push: read keys: %w", err)
	}
	if !ok {
		fresh, err := s.generate()
		if err != nil {
			return VAPID{}, fmt.Errorf("push: make keys: %w", err)
		}
		if err := s.store.SavePushVAPIDIfAbsent(ctx, fresh); err != nil {
			return VAPID{}, fmt.Errorf("push: save keys: %w", err)
		}
		if k, ok, err = s.store.PushVAPID(ctx); err != nil || !ok {
			return VAPID{}, fmt.Errorf("push: read saved keys: %w", errors.Join(err, errMissingKeys))
		}
	}
	s.keys = &k

	return k, nil
}

var errMissingKeys = errors.New("keys missing after save")

func (s *Service) preferences(ctx context.Context) (Preferences, error) {
	p, ok, err := s.store.PushPreferences(ctx)
	if err != nil {
		return Preferences{}, fmt.Errorf("push: read preferences: %w", err)
	}
	if !ok {
		return DefaultPreferences(), nil
	}

	return p, nil
}

// Config is the key a browser subscribes with and the owner's choices.
func (s *Service) Config(ctx context.Context) (Config, error) {
	k, err := s.vapid(ctx)
	if err != nil {
		return Config{}, err
	}
	p, err := s.preferences(ctx)
	if err != nil {
		return Config{}, err
	}

	return Config{VAPIDPublicKey: k.Public, Events: p}, nil
}

// SetPreferences saves the choices every device shares.
func (s *Service) SetPreferences(ctx context.Context, p Preferences) error {
	if err := s.store.SavePushPreferences(ctx, p); err != nil {
		return fmt.Errorf("push: save preferences: %w", err)
	}

	return nil
}

// MaxDevices is how many devices may be subscribed at once. One owner has a
// handful, so more is a sign of abuse.
const MaxDevices = 20

// ErrTooManyDevices means MaxDevices are already subscribed.
var ErrTooManyDevices = errors.New("push: too many devices")

// The API spec's maxLength for a subscription's parts.
const (
	maxEndpoint = 2048
	maxKey      = 256
)

// Subscribe turns notifications on for one device.
func (s *Service) Subscribe(ctx context.Context, sub Subscription) error {
	u, err := url.Parse(sub.Endpoint)
	if err != nil || u.Scheme != "https" || u.Host == "" || sub.P256dh == "" || sub.Auth == "" || privateLiteral(u.Hostname()) ||
		len(sub.Endpoint) > maxEndpoint || len(sub.P256dh) > maxKey || len(sub.Auth) > maxKey {
		return ErrInvalidSubscription
	}
	if err := s.checkRoom(ctx, sub.Endpoint); err != nil {
		return err
	}
	if err := s.store.SavePushSubscription(ctx, sub); err != nil {
		return fmt.Errorf("push: save subscription: %w", err)
	}

	return nil
}

// checkRoom refuses a new device once MaxDevices are kept. A device already
// kept can always renew its keys.
func (s *Service) checkRoom(ctx context.Context, endpoint string) error {
	subs, err := s.store.PushSubscriptions(ctx)
	if err != nil {
		return fmt.Errorf("push: read subscriptions: %w", err)
	}
	if len(subs) < MaxDevices {
		return nil
	}
	for _, kept := range subs {
		if kept.Endpoint == endpoint {
			return nil
		}
	}

	return ErrTooManyDevices
}

// privateLiteral is a host written as an address that isn't a public one. A
// name is checked when it is dialled, since only then is its address known.
func privateLiteral(host string) bool {
	ip := net.ParseIP(host)

	return ip != nil && !PublicOnly(ip)
}

// Unsubscribe turns notifications off for one device. A device that isn't
// subscribed is not an error.
func (s *Service) Unsubscribe(ctx context.Context, endpoint string) error {
	if err := s.store.DeletePushSubscription(ctx, endpoint); err != nil {
		return fmt.Errorf("push: delete subscription: %w", err)
	}

	return nil
}

// SendTest sends a test notification to one device, whatever the choices are.
func (s *Service) SendTest(ctx context.Context, endpoint string) error {
	subs, err := s.store.PushSubscriptions(ctx)
	if err != nil {
		return fmt.Errorf("push: read subscriptions: %w", err)
	}
	for _, sub := range subs {
		if sub.Endpoint != endpoint {
			continue
		}
		keys, err := s.vapid(ctx)
		if err != nil {
			return err
		}
		body, err := json.Marshal(Payload{Title: "Forge Board: test notification", Body: "Notifications work on this device", Tag: "test", URL: "/"})
		if err != nil {
			return fmt.Errorf("push: encode: %w", err)
		}
		if err := s.sender.Send(ctx, sub, body, keys); err != nil {
			if errors.Is(err, ErrGone) {
				_ = s.store.DeletePushSubscription(ctx, sub.Endpoint)
			}

			return fmt.Errorf("push: send test: %w", err)
		}

		return nil
	}

	return ErrUnknownDevice
}

// notify sends p to every device when on says its kind is wanted. A device
// whose subscription is gone is forgotten; any other failure is logged and the
// next device still gets its copy.
func (s *Service) notify(ctx context.Context, wanted func(Preferences) bool, p Payload) {
	prefs, err := s.preferences(ctx)
	if err != nil {
		slog.Warn("push: not sent", "error", err)

		return
	}
	if !wanted(prefs) {
		return
	}
	subs, err := s.store.PushSubscriptions(ctx)
	if err != nil {
		slog.Warn("push: not sent", "error", err)

		return
	}
	if len(subs) == 0 {
		return
	}
	keys, err := s.vapid(ctx)
	if err != nil {
		slog.Warn("push: not sent", "error", err)

		return
	}
	body, err := json.Marshal(p)
	if err != nil {
		slog.Warn("push: not sent", "error", err)

		return
	}
	var wg sync.WaitGroup
	slots := make(chan struct{}, sendParallelism)
	for _, sub := range subs {
		slots <- struct{}{}
		wg.Add(1)
		go func() {
			defer func() { <-slots; wg.Done() }()
			switch err := s.sender.Send(ctx, sub, body, keys); {
			case err == nil:
			case errors.Is(err, ErrGone):
				_ = s.store.DeletePushSubscription(ctx, sub.Endpoint)
			default:
				// The sender's error names the host and no device.
				slog.Warn("push: a device could not be reached", "host", hostOf(sub.Endpoint), "error", err)
			}
		}()
	}
	wg.Wait()
}

// sendParallelism bounds how many devices one notification is sent to at once.
const sendParallelism = 4

// hostOf is the push service's host, which is all a log needs: the rest of an
// endpoint identifies the device.
func hostOf(endpoint string) string {
	u, err := url.Parse(endpoint)
	if err != nil {
		return ""
	}

	return strings.ToLower(u.Host)
}
