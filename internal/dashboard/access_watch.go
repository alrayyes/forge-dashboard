package dashboard

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"
)

// AccessWatchStore is what the access watch needs of the store: the last read
// of each repository, and the list the board draws.
type AccessWatchStore interface {
	AccessBaselineStore
	RecordAccessChange(ctx context.Context, c AccessChange) error
	RemoveAccessChange(ctx context.Context, id string) error
}

// accessWatchEvery is how often a refresh reads each repository's deploy keys
// and collaborators.
const accessWatchEvery = time.Hour

// WithAccessWatch has a full refresh read, at most once an hour, the deploy
// keys, collaborators and visibility of every repository of a forge that can't
// say when they change (Forgejo sends no webhook for them), and list what is
// new since the last read as an access change. A repository's first read only
// sets its baseline, so what was there already raises nothing.
func WithAccessWatch(s AccessWatchStore) AggregatorOption {
	return func(a *Aggregator) { a.accessWatch = s }
}

func (a *Aggregator) watchAccess(ctx context.Context, snap Snapshot) {
	if a.accessWatch == nil {
		return
	}
	now := a.now()
	last := a.accessWatchedAt.Load()
	if last != 0 && now.Sub(time.Unix(0, last)) < accessWatchEvery {
		return
	}
	if !a.accessWatchedAt.CompareAndSwap(last, now.UnixNano()) {
		return
	}

	var wg sync.WaitGroup
	var changed sync.Once
	slots := make(chan struct{}, DefaultMaxConcurrency)
	for _, t := range accessTargets(a.sources, snap) {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			if a.watchRepoAccess(ctx, t.reader, t.repo, now) {
				changed.Do(func() {
					a.secretRevision.Add(1)
					a.Republish()
				})
			}
		})
	}
	wg.Wait()
}

type accessTarget struct {
	reader AccessReader
	repo   Repo
}

// accessTargets pairs each repository with the source of its forge, for the
// sources that can read access.
func accessTargets(sources []Source, snap Snapshot) []accessTarget {
	var out []accessTarget
	for _, src := range sources {
		reader, ok := src.(AccessReader)
		if !ok {
			continue
		}
		for _, repo := range snap.Repos {
			if repo.Forge == src.Forge() {
				out = append(out, accessTarget{reader: reader, repo: repo})
			}
		}
	}

	return out
}

// watchRepoAccess reads one repository and compares it with its baseline. It
// reports whether the list moved. A read that fails, or is refused, changes
// nothing: an error must never read as every key removed.
func (a *Aggregator) watchRepoAccess(ctx context.Context, reader AccessReader, repo Repo, now time.Time) bool {
	owner, name, ok := strings.Cut(repo.FullName, "/")
	if !ok {
		return false
	}
	state, err := reader.ReadAccess(ctx, owner, name)
	switch {
	case errors.Is(err, ErrAccessRefused):
		return false
	case err != nil:
		// The reader logs the forge's own failure.
		return false
	}
	base, seen, err := a.accessWatch.AccessBaseline(ctx, repo.Forge, repo.FullName)
	if err != nil {
		slog.Warn("could not read an access baseline", "forge", repo.Forge, "repo", repo.FullName, "error", err)

		return false
	}

	current := AccessBaseline{Visibility: repo.Visibility, Collaborators: slices.Clone(state.Collaborators)}
	if current.Visibility == "" {
		current.Visibility = base.Visibility
	}
	for _, k := range state.Keys {
		current.Keys = append(current.Keys, k.ID)
	}

	moved := false
	if seen {
		moved, err = a.applyAccessDiff(ctx, repo, base, current, state, now)
		if err != nil {
			slog.Warn("could not record access changes", "forge", repo.Forge, "repo", repo.FullName, "error", err)

			return moved
		}
	}
	if err := a.accessWatch.SaveAccessBaseline(ctx, repo.Forge, repo.FullName, current); err != nil {
		slog.Warn("could not save an access baseline", "forge", repo.Forge, "repo", repo.FullName, "error", err)
	}

	return moved
}

// applyAccessDiff records what current has that base hadn't, and removes the
// lines of what it no longer has.
func (a *Aggregator) applyAccessDiff(ctx context.Context, repo Repo, base, current AccessBaseline, state AccessState, now time.Time) (bool, error) {
	add, gone := planAccessDiff(repo, base, current, state)
	for _, c := range add {
		if c.At.IsZero() || c.At.Year() < 2000 {
			c.At = now
		}
		if err := a.accessWatch.RecordAccessChange(ctx, c); err != nil {
			return true, fmt.Errorf("record access change: %w", err)
		}
	}
	for _, id := range gone {
		if err := a.accessWatch.RemoveAccessChange(ctx, id); err != nil {
			return true, fmt.Errorf("remove access change: %w", err)
		}
	}

	return len(add)+len(gone) > 0, nil
}

// planAccessDiff is the lines to add and the ids to remove.
func planAccessDiff(repo Repo, base, current AccessBaseline, state AccessState) ([]AccessChange, []string) {
	var add []AccessChange
	var gone []string
	id := func(kind AccessChangeKind, ref string) string {
		return AccessChangeID(repo.Forge, repo.FullName, kind, ref)
	}
	page := func(p string) string { return strings.TrimSuffix(repo.URL, "/") + p }

	wasPublic, isPublic := base.Visibility == VisibilityPublic, current.Visibility == VisibilityPublic
	switch {
	case base.Visibility != "" && !wasPublic && isPublic:
		add = append(add, AccessChange{ID: id(AccessPublic, ""), Kind: AccessPublic, URL: page("/settings")})
	case wasPublic && !isPublic:
		gone = append(gone, id(AccessPublic, ""))
	}
	newKeys, oldKeys := diffRefs(base.Keys, current.Keys)
	for _, k := range state.Keys {
		if slices.Contains(newKeys, k.ID) {
			add = append(add, AccessChange{
				ID: id(AccessDeployKey, k.ID), Kind: AccessDeployKey, Subject: k.Title,
				CanWrite: k.CanWrite, At: k.Added.UTC(), URL: page("/settings/keys"),
			})
		}
	}
	for _, ref := range oldKeys {
		gone = append(gone, id(AccessDeployKey, ref))
	}
	newPeople, oldPeople := diffRefs(base.Collaborators, current.Collaborators)
	for _, login := range newPeople {
		add = append(add, AccessChange{
			ID: id(AccessCollaborator, login), Kind: AccessCollaborator, Subject: login, URL: page("/settings/collaboration"),
		})
	}
	for _, ref := range oldPeople {
		gone = append(gone, id(AccessCollaborator, ref))
	}

	for i := range add {
		add[i].Forge, add[i].Repo = repo.Forge, repo.FullName
	}

	return add, gone
}

// diffRefs is what after has that before hasn't, and what before has that
// after hasn't.
func diffRefs(before, after []string) ([]string, []string) {
	var added, removed []string
	for _, r := range after {
		if !slices.Contains(before, r) {
			added = append(added, r)
		}
	}
	for _, r := range before {
		if !slices.Contains(after, r) {
			removed = append(removed, r)
		}
	}

	return added, removed
}
