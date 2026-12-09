package dashboard

import "context"

// StackMemberReader is what a forge client gives a merge-stack job to read a
// member with. The read is one request that fills everything but the checks;
// the checks are a second one, asked for only when the job needs them.
type StackMemberReader interface {
	// ReadStackMember fills every field of StackMemberState except CI.
	ReadStackMember(ctx context.Context, owner, name string, number int) (StackMemberState, error)
	// ReadStackMemberChecks is the result of the checks on member's head. A
	// forge that reruns checks when the base changes answers pending until the
	// rerun has begun, so a result from before the change is never returned.
	ReadStackMemberChecks(ctx context.Context, owner, name string, number int, member StackMemberState) (CIStatus, error)
}

// StackMemberArmedReader is implemented by a client whose pull request read
// doesn't say whether the forge's own auto-merge is on (Forgejo's is in the
// timeline), so it costs a request of its own.
type StackMemberArmedReader interface {
	ReadStackMemberArmed(ctx context.Context, owner, name string, number int) (bool, error)
}

// StackMemberClient is a forge client that can serve a merge-stack job.
type StackMemberClient interface {
	PullRequestMerger
	PullRequestRetargeter
	StackMemberReader
}

// StackFacts looks a pull request up in what the server already holds, the
// snapshot the webhooks keep current.
type StackFacts func(forge Forge, repo string, number int) (PullRequest, bool)

// StackForge is a StackMergeForge over a forge client. It spends a request
// only for what the server doesn't already know and can't be trusted to guess:
// the read of the member, and the checks when it can't say they are running.
type StackForge struct {
	StackMemberClient
	forge Forge
	facts StackFacts
}

// NewStackForge serves jobs on forge through client, using facts first.
func NewStackForge(forge Forge, client StackMemberClient, facts StackFacts) *StackForge {
	return &StackForge{StackMemberClient: client, forge: forge, facts: facts}
}

// StackMember implements StackMergeForge. A row of the snapshot is used only
// when it is of the very head and base the forge just reported, since a row
// of another commit or base says nothing of this one.
func (f *StackForge) StackMember(ctx context.Context, owner, name string, number int) (StackMemberState, error) {
	st, err := f.ReadStackMember(ctx, owner, name, number)
	if err != nil {
		return StackMemberState{}, err
	}
	row, known := f.facts(f.forge, owner+"/"+name, number)
	known = known && row.HeadSHA != "" && row.HeadSHA == st.HeadSHA && row.BaseBranch == st.Base

	if !st.AutoMergeArmed {
		if st.AutoMergeArmed, err = f.armed(ctx, owner, name, number, st); err != nil {
			return StackMemberState{}, err
		}
	}
	if st.Merged || st.Closed || st.Conflict || st.AutoMergeArmed {
		// The job decides on these before it looks at the checks.
		return st, nil
	}
	// Only "still running" is taken from the server. A green row may be of a run
	// that began before the base changed, and the forge says which.
	if known && row.CI == CIPending {
		st.CI = CIPending

		return st, nil
	}
	st.CI, err = f.ReadStackMemberChecks(ctx, owner, name, number, st)

	return st, err
}

// armed says whether auto-merge is on for st. The snapshot's row is never
// used for it, in either direction: a stale row saying armed would refuse a
// child that isn't, and one saying not armed would let an armed one through
// to be merged around its own auto-merge. The pull request read already says
// it on GitHub. Where it doesn't (Forgejo, whose timeline no webhook feeds),
// the client's own read is made now.
func (f *StackForge) armed(ctx context.Context, owner, name string, number int, st StackMemberState) (bool, error) {
	reader, can := f.StackMemberClient.(StackMemberArmedReader)
	if !can || st.Merged || st.Closed {
		return false, nil
	}

	return reader.ReadStackMemberArmed(ctx, owner, name, number) //nolint:wrapcheck // the caller says which member
}
