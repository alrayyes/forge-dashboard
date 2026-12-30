package dashboard

import (
	"context"
	"time"
)

// RepoMilestone is one milestone of a repository as the milestones list holds
// it: the facts only. Whether it is overdue or done is for the caller to say.
type RepoMilestone struct {
	Forge       Forge
	Repo        string
	Number      int
	Title       string
	Description string
	State       MilestoneState
	// DueOn is a calendar date (2006-01-02), empty when there is none.
	DueOn string
	// OpenCount and ClosedCount are issues only, pull requests not counted.
	OpenCount   int
	ClosedCount int
	URL         string
	UpdatedAt   time.Time
}

// MilestoneRead is where the reading of one repository's milestones stands.
type MilestoneRead struct {
	Forge Forge
	Repo  string
	// ReadAt is when the list was last known to be right; zero until read.
	ReadAt time.Time
	// ListedAt is when the forge last listed them. A delivery moves ReadAt
	// and not this, since it says nothing about the other milestones.
	ListedAt time.Time
	Failed   bool
	// Stale says something happened since ReadAt that the list can't have
	// followed by itself, such as an issue closing, so it is to be read again.
	Stale bool
}

// MilestoneDelivery is the milestone a milestone delivery carries, which
// the milestones list is updated from with no forge read. A delivery's issue
// counts may include pull requests, so the stored counts are kept.
type MilestoneDelivery struct {
	Number      int
	Title       string
	Description string
	State       MilestoneState
	DueOn       string
	URL         string
	UpdatedAt   string
	// Removed says the milestone was deleted.
	Removed bool
}

// MilestoneLister is an optional capability: a source that can list every
// milestone of a repository, open and closed, with its issue counts.
type MilestoneLister interface {
	ReadsMilestones() bool
	ListMilestones(ctx context.Context, owner, name string) ([]RepoMilestone, error)
}

// milestoneListingClient is a forge client that can list milestones.
type milestoneListingClient interface {
	ListMilestones(ctx context.Context, owner, name string) ([]RepoMilestone, error)
}

// MilestoneStore keeps the milestones list across restarts.
type MilestoneStore interface {
	Milestones(ctx context.Context) ([]RepoMilestone, error)
	MilestoneReads(ctx context.Context) ([]MilestoneRead, error)
	StartMilestoneRead(ctx context.Context, forge Forge, repo string) error
	SaveMilestoneRead(ctx context.Context, forge Forge, repo string, milestones []RepoMilestone, at time.Time) error
	FailMilestoneRead(ctx context.Context, forge Forge, repo string) error
}
