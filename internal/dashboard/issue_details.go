package dashboard

import (
	"context"
	"slices"
	"strconv"
)

// IssueState is whether the forge has the issue open or closed right now.
type IssueState string

const (
	// IssueStateOpen is an issue the forge has open.
	IssueStateOpen IssueState = "open"
	// IssueStateClosed is an issue the forge has closed.
	IssueStateClosed IssueState = "closed"
	// IssueStateUnknown is an issue whose state wasn't read. A reference
	// carries it when the data already fetched doesn't say; it is never
	// folded into open or closed.
	IssueStateUnknown IssueState = "unknown"
)

// ItemKind says what a number turned out to be. A forge shares one number
// space between issues and pull requests, so a reference to #12 can be either.
type ItemKind string

const (
	// ItemKindIssue is an issue.
	ItemKindIssue ItemKind = "issue"
	// ItemKindPullRequest is a pull request.
	ItemKindPullRequest ItemKind = "pullRequest"
)

// ReferencedState is where a pull request stands on its forge. IssueState
// folds merged into closed, which an issue's dialog is happy with; a pull
// request's header says which.
type ReferencedState string

const (
	// ReferencedStateOpen is a pull request the forge has open.
	ReferencedStateOpen ReferencedState = "open"
	// ReferencedStateClosed is a pull request closed without merging.
	ReferencedStateClosed ReferencedState = "closed"
	// ReferencedStateMerged is a pull request that was merged.
	ReferencedStateMerged ReferencedState = "merged"
)

// IssuePullRequest is what a pull request opened from a bare number needs for
// its header, when the board has no row for it. Matches
// components.schemas.IssuePullRequest.
type IssuePullRequest struct {
	Title string          `json:"title"`
	State ReferencedState `json:"state"`
	// Author is nil for a deleted account.
	Author *Person `json:"author"`
	// ReviewCommentCount and ReviewCommentsTruncated count the review comments
	// on lines of code, as PullRequestDetails does (#5063).
	ReviewCommentCount      int  `json:"reviewCommentCount"`
	ReviewCommentsTruncated bool `json:"reviewCommentsTruncated"`
	// URL is the pull request's web address, set by the API layer. Empty when
	// the forge's web base is unknown, and then left out of the response.
	URL string `json:"url,omitempty"`
}

// ReferenceDirection says which way a reference points, seen from the item
// whose details were asked for.
type ReferenceDirection string

const (
	// ReferenceIncoming is another item that refers to this one.
	ReferenceIncoming ReferenceDirection = "incoming"
	// ReferenceOutgoing is an item this one refers to, read from its text
	// (OutgoingReferences) and looked up on the forge.
	ReferenceOutgoing ReferenceDirection = "outgoing"
)

// ReferenceRelation is what the referring item does to the referred-to one.
type ReferenceRelation string

const (
	// RelationCloses closes the item when it merges.
	RelationCloses ReferenceRelation = "closes"
	// RelationRefs references the item without closing it.
	RelationRefs ReferenceRelation = "refs"
	// RelationMentions names the item. A forge's timeline can't tell it from
	// refs, so a forge client reports both as mentions and ClassifyIncoming
	// reads the referring item's text to tell them apart.
	RelationMentions ReferenceRelation = "mentions"
)

// ItemReference is one issue or pull request related to the item whose details
// were asked for. Matches components.schemas.ItemReference. PageURL is set by
// the API from Forge, Repo, Number and Kind, not by a forge client.
type ItemReference struct {
	Forge     Forge              `json:"forge"`
	Repo      string             `json:"repo"`
	Number    int                `json:"number"`
	Title     string             `json:"title"`
	URL       string             `json:"url"`
	PageURL   string             `json:"pageUrl"`
	Kind      ItemKind           `json:"kind"`
	State     ReferencedState    `json:"state"`
	Direction ReferenceDirection `json:"direction"`
	Relation  ReferenceRelation  `json:"relation"`
	// Body is the referring item's description, which a forge client sets so
	// ClassifyIncoming can read how it names the issue. Never sent.
	Body string `json:"-"`
}

// ReferencePageURL is the address on this dashboard that opens the referenced
// item's pop-up: its pull request page or the Issues page.
func ReferencePageURL(ref ItemReference) string {
	if ref.Kind == ItemKindPullRequest {
		return "/pull-requests.html?pr=" + string(ref.Forge) + "/" + ref.Repo + "/" + strconv.Itoa(ref.Number)
	}

	return IssuePageURL(ref.Forge, ref.Repo, ref.Number)
}

// MaxReferences caps the references one read returns.
const MaxReferences = 50

// IssueDetails is what the issue dialog shows: the description and the
// conversation, read the way a pull request's are. Matches
// components.schemas.IssueDetails.
type IssueDetails struct {
	DetailsFreshness
	Kind  ItemKind   `json:"kind"`
	State IssueState `json:"state"`
	// CloseReasonSupported is true when closing this issue can record why. The
	// API sets it, from the forge's capabilities.
	CloseReasonSupported bool `json:"closeReasonSupported"`
	// ShippedIn lists the releases whose notes name this item, oldest first.
	// The API sets it on every answer, from the stored releases.
	ShippedIn []ShippedRelease `json:"shippedIn"`
	// PullRequest is set only when Kind is pullRequest.
	PullRequest *IssuePullRequest `json:"pullRequest,omitempty"`
	// TimeSpentSeconds is the time logged on an issue. Zero, and left out of
	// the response, where none is logged, the repository has time tracking off,
	// the read of it failed or the forge has no time tracking.
	TimeSpentSeconds  int64            `json:"timeSpentSeconds,omitempty"`
	Description       DetailsBody      `json:"description"`
	Comments          []DetailsComment `json:"comments"`
	CommentCount      int              `json:"commentCount"`
	CommentsTruncated bool             `json:"commentsTruncated"`
	// References are the items that refer to this one, newest first, then the
	// ones this one refers to. Never nil once the API has answered.
	References []ItemReference `json:"references"`
	// SubIssueProgress is nil for an issue with no sub-issues, and on a forge
	// without them.
	SubIssueProgress *SubIssueProgress `json:"subIssueProgress,omitempty"`
	// SubIssues are the first MaxIssueLinks sub-issues, open and closed.
	SubIssues []IssueLink `json:"subIssues,omitempty"`
	// Blockers are the open issues blocking this one, at most MaxIssueLinks.
	Blockers []IssueLink `json:"blockers,omitempty"`
}

// MaxIssueLinks caps the sub-issues and the blockers one read returns.
const MaxIssueLinks = 50

// IssueLink is an issue named in another one's dialog: a sub-issue or a
// blocker, in any repository. Matches components.schemas.IssueLink.
type IssueLink struct {
	Repo   string     `json:"repo"`
	Number int        `json:"number"`
	Title  string     `json:"title"`
	State  IssueState `json:"state"`
	// BlockedBy is set on a sub-issue something open blocks.
	BlockedBy *BlockedBy `json:"blockedBy,omitempty"`
}

// IssueDetailer is implemented by a Source that can read one of its own
// issues' description, comments and reactions on demand, the sibling of
// PullRequestDetailer and never part of a refresh for the same reason: the
// dialog is the only reader.
type IssueDetailer interface {
	GetIssueDetails(ctx context.Context, owner, name string, number int) (IssueDetails, error)
}

// NewestFirstReferences turns a forge's cross references, oldest first and
// possibly naming one item more than once, into the list the API returns:
// newest first, one entry per item, at most MaxReferences. An item holds the
// strongest relation any of its entries has: closes, then refs, then mentions.
func NewestFirstReferences(oldestFirst []ItemReference) []ItemReference {
	var refs []ItemReference
	seen := map[string]int{}
	for _, ref := range slices.Backward(oldestFirst) {
		key := IssueKey(ref.Forge, ref.Repo, ref.Number)
		if at, ok := seen[key]; ok {
			if relationRank[ref.Relation] > relationRank[refs[at].Relation] {
				refs[at].Relation = ref.Relation
			}

			continue
		}
		seen[key] = len(refs)
		refs = append(refs, ref)
	}

	return refs[:min(len(refs), MaxReferences)]
}

// relationRank orders what an item can do to an issue, strongest highest.
var relationRank = map[ReferenceRelation]int{RelationMentions: 1, RelationRefs: 2, RelationCloses: 3}

// ClassifyIncoming sets each incoming reference's relation to the issue repo#number
// from the referring item's own text (Body), since a forge's timeline can't tell
// a Refs from a plain mention. A closing relation the forge reported is kept.
// Otherwise a Refs, Related to or See on the issue makes it refs, and the rest
// stay mentions, which is how the board reads an open pull request, so an open
// and a merged one with the same text land in the same group. It returns a
// copy without the text.
func ClassifyIncoming(refs []ItemReference, forge Forge, repo string, number int, baseURL string) []ItemReference {
	want := IssueKey(forge, repo, number)
	out := make([]ItemReference, len(refs))
	for i, ref := range refs {
		if ref.Relation != RelationCloses && ref.Direction == ReferenceIncoming {
			for _, named := range ReferencedIssueRefs(forge, ref.Title, ref.Body, ref.Repo, ref.Number, baseURL) {
				if IssueKey(forge, named.Repo, named.Number) == want {
					ref.Relation = RelationRefs

					break
				}
			}
		}
		ref.Body = ""
		out[i] = ref
	}

	return out
}
