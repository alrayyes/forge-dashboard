package api

import (
	"slices"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// closedItem names a pull request or an issue that was merged or closed.
type closedItem struct {
	repo   string
	number int
}

// withoutClosed is notices as they are once item has closed, and the hide ids
// of the lines that went. Only a mention outlives its item: an assignment and a
// review request are read of open items alone. notices is left as it was, a
// caller may still hold it.
func withoutClosed(notices []dashboard.ForgeNotice, item closedItem) ([]dashboard.ForgeNotice, []string) {
	out := make([]dashboard.ForgeNotice, 0, len(notices))

	var gone []string

	for _, n := range notices {
		switch {
		case n.Repo != item.repo || n.Number != item.number:
		case n.Kind == dashboard.NoticeMention || slices.Contains(n.Kinds, dashboard.NoticeMention):
			n.Kind, n.Kinds = dashboard.NoticeMention, []dashboard.NoticeKind{dashboard.NoticeMention}
		default:
			gone = append(gone, n.HideID)

			continue
		}
		out = append(out, n)
	}

	return out, gone
}

// drop takes a closed item out of every kept list, and out of the reads that
// are still under way, so no forge is asked again. It gives the hide ids of the
// lines that went.
func (n *NoticeReads) drop(item closedItem) []string {
	n.mu.Lock()
	defer n.mu.Unlock()

	if n.reading > 0 {
		n.closed = append(n.closed, item)
	}

	var gone []string

	for account, kept := range n.seen {
		notices, ids := withoutClosed(kept.list.notices, item)
		kept.list.notices = notices
		n.seen[account] = kept
		gone = append(gone, ids...)
	}

	return gone
}

// dropLines forgets the lines of list in repo with these ids, and tells
// whether any was there.
func (n *needsTally) dropLines(list needsList, repo string, ids []string) bool {
	if n == nil {
		return false
	}
	n.mu.Lock()
	defer n.mu.Unlock()

	kept := n.lists[list]
	left := slices.DeleteFunc(slices.Clone(kept.items), func(item settings.HiddenItem) bool {
		return item.FullName == repo && slices.Contains(ids, item.ID)
	})
	if len(left) == len(kept.items) {
		return false
	}
	kept.items = left
	n.lists[list] = kept

	return true
}

// dropClosedNotice takes a merged or closed item's line off the Needs you list
// and its count at once, and tells the open pages (#9181).
func dropClosedNotice(deps Deps, forge dashboard.Forge, repo string, number int) {
	if forge != dashboard.ForgeForgejo {
		return
	}
	gone := deps.NoticeReads.drop(closedItem{repo: repo, number: number})
	if deps.needs.dropLines(listNotifications, repo, gone) && deps.Service != nil {
		deps.Service.Republish()
	}
}

// dropDeliveredNotices does the same for what a signed delivery says closed.
func dropDeliveredNotices(deps Deps, d dashboard.Delivery) {
	if d.Change == nil {
		return
	}
	for _, f := range d.Change.Facts {
		switch f.Kind {
		case dashboard.FactPullRequestMerged, dashboard.FactPullRequestClosed, dashboard.FactIssueClosed:
			dropClosedNotice(deps, f.Forge, f.Repo, f.Number)
		}
	}
}
