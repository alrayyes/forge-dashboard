package dashboard

import (
	"slices"
	"time"
)

// A published release states its tag, when it was published and where it can
// be read, which is all a row's latest release holds. Once the record proves a
// forge's releases always agreed with the read that followed, the row takes the
// release from the delivery at once and the repository's rows are not read for
// it. The delivery says nothing of the commits since, so the row's count of
// them is no longer known until a read answers it.
//
// A release is shown only when it is the one fact kept for its repository and
// is not in doubt: two releases at one time with different tags can't be put in
// order, and a release deleted since was never the latest. The release is held
// for a day, so a read begun before the delivery can't take it back, and a
// repeat of it changes nothing. A read begun after it decides.

// showRelease puts a proven release on its repository's row, and says whether
// that changed the row.
func (b *board) showRelease(c factArrived, at time.Time) bool {
	f := c.fact
	if !c.trusted || f.Kind != FactRelease || f.Tag == "" || f.URL == "" || f.At == 0 {
		return false
	}
	key := repoKey{f.Forge, f.Repo}
	i := slices.IndexFunc(b.pending, func(p pendingFact) bool {
		return p.fact.Kind == FactRelease && p.fact.Forge == f.Forge && p.fact.Repo == f.Repo
	})
	if i < 0 {
		return false
	}
	if p := b.pending[i]; p.ambiguous {
		// What the row shows may be the wrong one of the two: let a read decide.
		delete(b.shownReleases, key)

		return false
	} else if p.fact.Tag != f.Tag || p.fact.At != f.At {
		return false
	}
	if _, held := b.shownReleases[key]; !held && len(b.shownReleases) >= maxPendingFacts {
		return false
	}
	rows, ok, changed := withLatestRelease(b.snap.MainBranches, key, &MainBranchRelease{Tag: f.Tag, URL: f.URL})
	if !ok {
		return false
	}
	b.shownReleases[key] = pendingFact{fact: f, seq: c.seq, at: at}
	b.snap.MainBranches = rows

	return changed
}

// releaseShown reports whether f is the release a proven delivery put on its
// row, so there is nothing left to read for it.
func (b *board) releaseShown(f Fact) bool {
	p, ok := b.shownReleases[repoKey{f.Forge, f.Repo}]

	return ok && f.Kind == FactRelease && p.fact.Tag == f.Tag && p.fact.At == f.At
}

// withLatestRelease is rows with key's row showing release, and whether the
// repository has a row and whether the row changed.
func withLatestRelease(rows []MainBranch, key repoKey, release *MainBranchRelease) (_ []MainBranch, found, changed bool) {
	i := slices.IndexFunc(rows, func(m MainBranch) bool { return m.Forge == key.forge && m.FullName == key.repo })
	if i < 0 {
		return rows, false, false
	}
	if l := rows[i].LatestRelease; l != nil && *l == *release {
		return rows, true, false
	}
	rows = slices.Clone(rows)
	rows[i].LatestRelease = release
	if rows[i].Unreleased != nil {
		rows[i].Unreleased = &MainBranchUnreleased{Unknown: true}
	}

	return rows, true, true
}

// keepShownReleases puts the shown releases back on the rows of a read numbered
// seq that began before their delivery. A read of the repository that began
// later decides, and the release is forgotten.
func (b *board) keepShownReleases(seq uint64, readForges map[Forge]bool, at time.Time) {
	for key := range b.shownReleases {
		if readForges[key.forge] {
			b.keepShownRelease(key, seq, at)
		}
	}
}

// keepShownRelease is keepShownReleases for one repository.
func (b *board) keepShownRelease(key repoKey, seq uint64, at time.Time) {
	p, ok := b.shownReleases[key]
	if !ok {
		return
	}
	if seq > p.seq || at.Sub(p.at) >= pendingLife {
		delete(b.shownReleases, key)

		return
	}
	b.snap.MainBranches, _, _ = withLatestRelease(b.snap.MainBranches, key, &MainBranchRelease{Tag: p.fact.Tag, URL: p.fact.URL})
}
