package dashboard

import (
	"slices"
	"strings"
	"time"
)

// Once the record proves a forge's label sets of a kind reliable, the row is
// also relabelled from the delivery at once, as a title is. The delivery names
// the colour of each label too, since a row holds both; a statement that
// doesn't give one for every name it lists is compared with reads but never
// shown.

// LabelColours writes labels as a Fact holds their colours: one line of name,
// a tab and colour for each, in the order of their names.
func LabelColours(labels ...Label) string {
	lines := make([]string, 0, len(labels))
	for _, l := range slices.SortedFunc(slices.Values(labels), func(a, b Label) int { return strings.Compare(a.Name, b.Name) }) {
		lines = append(lines, l.Name+"\t"+l.Color)
	}

	return strings.Join(lines, labelSeparator)
}

// shownLabels is the labels f states, with their colours, and whether it gives
// a colour to every name it lists.
func (f Fact) shownLabels() ([]Label, bool) {
	out := []Label{}
	if f.Labels == "" {
		return out, f.LabelColours == ""
	}
	colours := map[string]string{}
	for line := range strings.SplitSeq(f.LabelColours, labelSeparator) {
		if i := strings.LastIndex(line, "\t"); i > 0 {
			colours[line[:i]] = line[i+1:]
		}
	}
	for name := range strings.SplitSeq(f.Labels, labelSeparator) {
		colour, ok := colours[name]
		if !ok {
			return nil, false
		}
		out = append(out, Label{Name: name, Color: colour})
	}

	return out, true
}

// labelSubject is the pull request or issue a labels fact is about.
type labelSubject struct {
	kind   FactKind
	forge  Forge
	repo   string
	number int
}

func (f Fact) labelSubject() labelSubject {
	return labelSubject{f.Kind, f.Forge, f.Repo, f.Number}
}

// showLabels relabels the row of a proven labels fact, and says whether it
// did. A delivery with no time, no newer than one already shown or compared, or
// older than one still to be compared, may be an old one, and changes nothing.
// Two sets of the same second can't be put in order: the second is not shown,
// and the first is no longer held against reads.
func (b *board) showLabels(c factArrived, at time.Time) bool {
	f := c.fact
	if !f.statesLabels() {
		return false
	}
	key := f.labelSubject()
	shown, held := b.shownLabels[key]
	if held && f.At == shown.fact.At && !sameLabels(f.Labels, shown.fact.Labels) {
		shown.ambiguous = true
		b.shownLabels[key] = shown

		return false
	}
	if !c.trusted || f.At == 0 || b.outdoneLabels(f) || b.alreadyComparedLabels(f, at) {
		return false
	}
	if _, whole := f.shownLabels(); !whole {
		return false
	}
	if held && f.At <= shown.fact.At || !held && len(b.shownLabels) >= maxPendingFacts {
		return false
	}
	p := pendingFact{fact: f, seq: c.seq, at: at}
	b.shownLabels[key] = p

	if f.Kind == FactIssueLabels {
		return b.relabelIssue(p)
	}

	return b.relabelPullRequest(p)
}

// outdoneLabels says whether a label set still to be compared is later than f,
// or as late and one of two that can't be put in order. noteLabels has run
// first, so f itself is pending unless one of those kept it out.
func (b *board) outdoneLabels(f Fact) bool {
	return slices.ContainsFunc(b.pending, func(p pendingFact) bool {
		return labelsKey(p.fact, f) && (p.fact.At > f.At || p.fact.At == f.At && p.ambiguous)
	})
}

// relabelIssue writes p's labels on its issue's row, if that is to take them.
func (b *board) relabelIssue(p pendingFact) bool {
	f := p.fact
	i := slices.IndexFunc(b.snap.Issues, func(row Issue) bool {
		return row.Forge == f.Forge && row.Repo == f.Repo && row.Number == f.Number
	})
	if i < 0 || !p.relabels(b.snap.Issues[i].Labels, b.snap.Issues[i].UpdatedAt) {
		return false
	}
	labels, _ := f.shownLabels()
	b.snap.Issues = slices.Clone(b.snap.Issues)
	b.snap.Issues[i].Labels = labels

	return true
}

// relabelPullRequest is relabelIssue for a pull request.
func (b *board) relabelPullRequest(p pendingFact) bool {
	f := p.fact
	i := slices.IndexFunc(b.snap.PullRequests, func(row PullRequest) bool {
		return row.Forge == f.Forge && row.Repo == f.Repo && row.Number == f.Number
	})
	if i < 0 || !p.relabels(b.snap.PullRequests[i].Labels, b.snap.PullRequests[i].UpdatedAt) {
		return false
	}
	labels, _ := f.shownLabels()
	b.snap.PullRequests = slices.Clone(b.snap.PullRequests)
	b.snap.PullRequests[i].Labels = labels

	return true
}

// relabels says whether a row with these labels and update time is to take p's
// labels: a row updated after the change already knows better.
func (p pendingFact) relabels(row []Label, updatedAt time.Time) bool {
	names := make([]string, 0, len(row))
	for _, l := range row {
		names = append(names, l.Name)
	}

	return !sameLabels(LabelSet(names...), p.fact.Labels) && updatedAt.Unix() <= p.fact.At
}

// keepShownLabels puts the shown label sets back, in place, on the rows of a
// read numbered seq that began before their delivery. A later read decides.
func (b *board) keepShownLabels(prs []PullRequest, issues []Issue, seq uint64, at time.Time) {
	if len(b.shownLabels) == 0 {
		return
	}
	keep := func(subject labelSubject, labels *[]Label, updatedAt time.Time) {
		p, ok := b.shownLabels[subject]
		if ok && !p.ambiguous && seq <= p.seq && at.Sub(p.at) < pendingLife && p.relabels(*labels, updatedAt) {
			*labels, _ = p.fact.shownLabels()
		}
	}
	for i := range prs {
		pr := &prs[i]
		keep(labelSubject{FactPullRequestLabels, pr.Forge, pr.Repo, pr.Number}, &pr.Labels, pr.UpdatedAt)
	}
	for i := range issues {
		row := &issues[i]
		keep(labelSubject{FactIssueLabels, row.Forge, row.Repo, row.Number}, &row.Labels, row.UpdatedAt)
	}
}
