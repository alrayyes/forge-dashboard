package github

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// ErrNoClosedIssueReader is why a read of closed issues failed for an
// installation that has no way to make it.
var ErrNoClosedIssueReader = errors.New("cannot read closed issues")

// ReadClosedIssues implements dashboard.ClosedIssueReader. Each installation is
// asked about its own repos only. If any installation fails, or cannot read at
// all, the read fails as a whole, so the caller's cursor stays where it was and
// no installation's closes are skipped.
func (m *Multi) ReadClosedIssues(ctx context.Context, repos []string, since time.Time) ([]dashboard.ClosedIssue, error) {
	var (
		out     []dashboard.ClosedIssue
		byOwner = map[int][]string{}
		order   []int
		errs    []error
	)
	for _, full := range repos {
		owner, name, _ := strings.Cut(full, "/")
		i := m.ownerIndex(owner, name)
		if _, seen := byOwner[i]; !seen {
			order = append(order, i)
		}
		byOwner[i] = append(byOwner[i], full)
	}

	for _, i := range order {
		if i >= len(m.members) {
			errs = append(errs, fmt.Errorf("no installation for %s: %w", byOwner[i][0], ErrNoClosedIssueReader))

			continue
		}
		r, ok := m.members[i].Source.(dashboard.ClosedIssueReader)
		if !ok {
			errs = append(errs, fmt.Errorf("installation %d: %w", m.members[i].ID, ErrNoClosedIssueReader))

			continue
		}
		issues, err := r.ReadClosedIssues(ctx, byOwner[i], since)
		if err != nil {
			errs = append(errs, fmt.Errorf("installation %d: %w", m.members[i].ID, err))

			continue
		}
		out = append(out, issues...)
	}

	return out, errors.Join(errs...)
}
