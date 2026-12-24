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

// ReadClosedIssues implements dashboard.ClosedIssueReader, as
// readByInstallation says.
func (m *Multi) ReadClosedIssues(ctx context.Context, repos []string, since time.Time) ([]dashboard.ClosedIssue, error) {
	return readByInstallation(m, repos, ErrNoClosedIssueReader, func(src dashboard.Source, own []string) ([]dashboard.ClosedIssue, bool, error) {
		r, ok := src.(dashboard.ClosedIssueReader)
		if !ok {
			return nil, false, nil
		}
		issues, err := r.ReadClosedIssues(ctx, own, since)

		return issues, true, err //nolint:wrapcheck // readByInstallation names the installation
	})
}

// readByInstallation asks each installation about its own repos only. If any
// installation fails, or cannot read at all, the read fails as a whole, so the
// caller's cursor stays where it was and no installation's closes are skipped.
// read reports false for a source that cannot make the read.
func readByInstallation[T any](m *Multi, repos []string, noReader error, read func(dashboard.Source, []string) ([]T, bool, error)) ([]T, error) {
	var (
		out     []T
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
			errs = append(errs, fmt.Errorf("no installation for %s: %w", byOwner[i][0], noReader))

			continue
		}
		items, ok, err := read(m.members[i].Source, byOwner[i])
		if !ok {
			err = noReader
		}
		if err != nil {
			errs = append(errs, fmt.Errorf("installation %d: %w", m.members[i].ID, err))

			continue
		}
		out = append(out, items...)
	}

	return out, errors.Join(errs...)
}
