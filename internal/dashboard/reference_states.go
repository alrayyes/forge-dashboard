package dashboard

// ReferenceState is what the dashboard already knows of where an issue or a
// pull request stands. Unknown is the absence of an answer, not a state of the
// item: a reader draws it as open (#6151).
type ReferenceState string

const (
	// ReferenceOpen is an item the dashboard holds as open.
	ReferenceOpen ReferenceState = "open"
	// ReferenceClosed is an item known closed, a pull request not merged.
	ReferenceClosed ReferenceState = "closed"
	// ReferenceMerged is a pull request known merged.
	ReferenceMerged ReferenceState = "merged"
	// ReferenceUnknown is an item nothing held says anything of.
	ReferenceUnknown ReferenceState = "unknown"
)

// Reference names one issue or pull request.
type Reference struct {
	Forge  Forge
	Repo   string
	Number int
}

// ResolvedReference is a Reference and what is known of it.
type ResolvedReference struct {
	Reference
	State ReferenceState
}

// ResolveReferenceStates answers for each ref, in order, from what is already
// held and never from a forge. An open row wins, as the freshest word. Then
// comes kept, a read of the item that something vouched for, then the ledger of
// closed issues. A repository the dashboard doesn't follow is unknown whatever
// is still kept of it, so a request can't probe one.
func ResolveReferenceStates(
	refs []Reference, snap Snapshot, closed []ClosedIssue, kept func(Reference) ReferenceState,
) []ResolvedReference {
	followed := map[detailsRepoKey]bool{}
	for _, r := range snap.Repos {
		followed[detailsRepoKey{r.Forge, r.FullName}] = true
	}
	open := map[detailsRow]bool{}
	for _, p := range snap.PullRequests {
		open[detailsRow{p.Forge, p.Repo, p.Number}] = true
	}
	for _, i := range snap.Issues {
		open[detailsRow{i.Forge, i.Repo, i.Number}] = true
	}
	shut := map[detailsRow]bool{}
	for _, c := range closed {
		shut[detailsRow{c.Forge, c.Repo, c.Number}] = true
	}

	out := make([]ResolvedReference, len(refs))
	for i, r := range refs {
		out[i] = ResolvedReference{Reference: r, State: ReferenceUnknown}
		row := detailsRow{r.Forge, r.Repo, r.Number}
		switch {
		case !followed[detailsRepoKey{r.Forge, r.Repo}]:
		case open[row]:
			out[i].State = ReferenceOpen
		default:
			if s := kept(r); s != ReferenceUnknown {
				out[i].State = s
			} else if shut[row] {
				out[i].State = ReferenceClosed
			}
		}
	}

	return out
}
