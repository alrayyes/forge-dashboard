package dashboard

import (
	"context"
	"errors"
	"time"
)

// ErrNotificationsUnavailable is the answer of a forge that won't list the
// account's notifications to this token, which was not granted them.
var ErrNotificationsUnavailable = errors.New("forge notifications are not available")

// NoticeKind is what is true of an item with an unread notification.
type NoticeKind string

// The values of NoticeKind, components.schemas.ForgeNotification.kind.
const (
	NoticeMention       NoticeKind = "mention"
	NoticeAssigned      NoticeKind = "assigned"
	NoticeReviewRequest NoticeKind = "reviewRequest"
)

// ForgeNotice is an unread notification that needs the account: an issue or
// pull request that mentions it, is assigned to it or asks for its review.
type ForgeNotice struct {
	Forge  Forge      `json:"forge"`
	Repo   string     `json:"fullName"`
	Number int        `json:"number"`
	Title  string     `json:"title"`
	URL    string     `json:"url"`
	Kind   NoticeKind `json:"kind"`
	// Kinds is every reason that holds: review request, assigned, mention.
	Kinds         []NoticeKind `json:"kinds"`
	IsPullRequest bool         `json:"isPullRequest"`
	// At is when the mention, assignment or request happened, or the
	// notification's last update where the forge doesn't say.
	At time.Time `json:"at"`
	Hiding
}

// NoticeList is what a read of the account's notices found.
type NoticeList struct {
	Notices []ForgeNotice
	// Partial is true when a page cap cut the read short, so what is left out
	// isn't known to be resolved.
	Partial bool
}

// NotificationReader is a Source that can list the account's notices. follows
// says which items are wanted, so nothing is read about the rest.
type NotificationReader interface {
	ReadNotifications(ctx context.Context, follows func(fullName string, pull bool) bool) (NoticeList, error)
}
