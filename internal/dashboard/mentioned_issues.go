package dashboard

import (
	"cmp"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"
)

// maxMentionScan bounds how many references one description is read for. The
// lists show maxClosingRefs of them once the closed ones are off
// (PullRequest.MentionedPlainly), so the scan leaves room for those.
//
// It is a bound on work and memory, not a promise: 100 early references (a
// long changelog) leave a later one unread even when the early ones turn out
// to be closed. The parser can't tell, since what closes depends on the branch
// and on the forge's own list, so a description that long is cut here.
const maxMentionScan = 100

// maxMentionBody is how much of a description is read, in bytes. Scanning
// costs time in step with the text (about a second per megabyte), and a
// description past this is a pasted log or changelog, not the author's own
// mentions. The title is always read.
const maxMentionBody = 64 << 10

// mentionRefPattern finds #N and owner/repo#N the way both forges auto-link
// them: at the start of the text or after whitespace, an opening punctuation
// mark or emphasis and table markup (** _ ~ |). The number has to end there
// too, which refEnds checks ("abc#1", "&#3" and "#4ff" are not references).
var mentionRefPattern = regexp.MustCompile(
	`(?:^|[\s\x0B\p{Z}\x{85}(\[{,;:>"'*_~|])(?:([0-9A-Za-z._-]+/[0-9A-Za-z._-]+))?#([0-9]+)`)

// markdownLinkPattern finds [text](target) on one line, with one level of
// brackets inside the text. The text of a link is not a reference
// ("[#1234](https://redirect.github.com/org/lib/issues/1234)" names an issue
// of org/lib, not of the pull request's repo), and a target counts only as a
// page on the forge, read before this runs.
var markdownLinkPattern = regexp.MustCompile(`\[(?:[^\[\]\n]|\[[^\[\]\n]*\])*\]\([^)\n]*\)`)

// referenceLinkPattern finds [text][label] and [text][], whose target sits in
// a definition further down. It is a link only when a definition names the
// label.
var referenceLinkPattern = regexp.MustCompile(`\[((?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]\[([^\[\]\n]*)\]`)

// linkDefinitionPattern finds a "[label]: target" definition as Markdown reads
// one: a single target, in angle brackets or not, on the same line or the
// next, and an optional title, also on the next line. A line with more words
// after the label ("[Context]: relates to #12") is prose and keeps its
// references.
var linkDefinitionPattern = regexp.MustCompile(
	`(?m)^ {0,3}\[([^\[\]\n]+)\]:[ \t]*(?:\r?\n[ \t]*)?(?:<[^>\n]*>|[^\s<]\S*)` +
		`(?:(?:[ \t]+|[ \t]*\r?\n[ \t]*)(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*\r?$`)

// shortcutLinkPattern finds a lone [label], a link when a definition names it.
var shortcutLinkPattern = regexp.MustCompile(`\[([^\[\]\n]+)\]`)

// anchorOpenPattern and anchorClosePattern find the tags of an HTML anchor, the
// form Dependabot writes its release notes in. Its href is read as a page link
// first; the text between them counts for nothing, like a Markdown link's.
var (
	anchorOpenPattern  = regexp.MustCompile(`(?i)<a\s[^>]*>`)
	anchorClosePattern = regexp.MustCompile(`(?i)</a\s*>`)
)

// mentionGHPattern finds the GH-N shorthand for a number in the same repo, read
// for a forge whose IssueRefSyntax is IssueRefHashOrGHPref.
var mentionGHPattern = regexp.MustCompile(`(?i)(?:^|[\s\x0B\p{Z}\x{85}(\[{,;:>"'*_~|])GH-([0-9]+)`)

// MentionedIssueRefs lists the issues and pull requests a pull request's
// title and body mention without closing them, in order of first appearance
// and without repeats. A mention is what GitHub and Forgejo both auto-link: #N,
// owner/repo#N, or a link to an issue or pull request page on the forge at
// baseURL ("https://git.example.com"); also GH-N where the forge's
// capabilities say it links that form (IssueRefSyntax). A closing
// reference is a mention here too: whether it closes depends on the branch
// the pull request aims at, so PullRequest.MentionedPlainly takes the closed ones
// off. The pull request itself (number in repo) is not one. Code and HTML
// comments count for nothing, as for closing references; a quoted line still
// counts, since both forges link a reference inside a quote. The text of a
// link, Markdown or HTML, counts for nothing, and so does a link to another
// host. Only the first 64 KiB of the body is read.
// Never nil.
func MentionedIssueRefs(forge Forge, title, body, repo string, number int, baseURL string) []IssueRef {
	return scanMentions(forge, title, body, repo, number, baseURL, nil)
}

// scanMentions is MentionedIssueRefs, keeping only the references keep accepts
// when it is set. keep gets the text that was read and where the reference
// starts in it.
func scanMentions(forge Forge, title, body, repo string, number int, baseURL string, keep func(text string, at int) bool) []IssueRef {
	if keep == nil {
		keep = func(string, int) bool { return true }
	}
	refs := []IssueRef{}
	seen := map[string]struct{}{}
	base := strings.TrimRight(baseURL, "/")

	// The title is plain text, not Markdown, so "[Fix]: #12" there is no link
	// definition; mentionCandidates reads definitions only past titleLen.
	titleText := uncountedText.ReplaceAllString(title, " ")
	text := titleText + "\n" + uncountedText.ReplaceAllString(clip(body, maxMentionBody), " ")

	for _, f := range mentionCandidates(forge, text, base, len(titleText)+1) {
		n, err := strconv.Atoi(f.number)
		if err != nil || n <= 0 {
			continue
		}
		if !keep(text, f.at) {
			continue
		}
		target := mentionTarget(f.repo, repo)
		if n == number && strings.EqualFold(target, repo) {
			continue
		}
		key := strings.ToLower(target) + "#" + f.number
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		refs = append(refs, IssueRef{Repo: target, Number: n, URL: base + "/" + target + "/issues/" + f.number})
		if len(refs) == maxMentionScan {
			break
		}
	}

	return refs
}

// mentionTarget is the repo a reference points at: the pull request's own
// repo for a plain #N or the same name in another case, else the named one
// lowercased, since both forges match repository names without regard to case.
func mentionTarget(named, own string) string {
	if named == "" || strings.EqualFold(named, own) {
		return own
	}

	return strings.ToLower(named)
}

// candidate is a reference found in text, before it is checked against the
// pull request it came from.
type candidate struct {
	at     int
	repo   string
	number string
}

// pagePatterns caches the pattern for a forge's issue and pull request pages
// by base address, since a refresh reads every pull request against one base.
var pagePatterns sync.Map

func pagePattern(base string) *regexp.Regexp {
	if cached, ok := pagePatterns.Load(base); ok {
		return cached.(*regexp.Regexp)
	}
	pattern := regexp.MustCompile(`(?i)` + regexp.QuoteMeta(base) +
		`/([0-9A-Za-z._-]+/[0-9A-Za-z._-]+)/(?:issues|pulls?)/([0-9]+)\b`)
	pagePatterns.Store(base, pattern)

	return pattern
}

// refEnds reports whether the reference that ends at end in text stands
// alone: a letter or digit right after it makes it part of a longer word.
func refEnds(text string, end int) bool {
	if end >= len(text) {
		return true
	}
	r, _ := utf8.DecodeRuneInString(text[end:])

	return !unicode.IsLetter(r) && !unicode.IsDigit(r)
}

// mentionCandidates finds every reference in text in the order it appears. A
// page link on the forge is read first, link targets included, so its number
// isn't found twice; then link text and other links are blanked. Link
// definitions count only from bodyAt on, where the description starts.
func mentionCandidates(forge Forge, text, base string, bodyAt int) []candidate {
	var all []candidate

	// Definitions are found before the page links are blanked, since a
	// target that is a page on the forge would otherwise be only spaces.
	// Every blanking keeps the length of the text, so the places hold.
	definitions := definitionsFrom(text, bodyAt)
	if base != "" {
		page := pagePattern(base)
		for _, m := range page.FindAllStringSubmatchIndex(text, -1) {
			all = append(all, candidate{m[0], text[m[2]:m[3]], text[m[4]:m[5]]})
		}
		text = blank(text, page)
	}
	text = blankAnchors(text)
	text = blank(text, markdownLinkPattern)
	text = blankDefinedLinks(text, definitions)
	for _, m := range mentionRefPattern.FindAllStringSubmatchIndex(text, -1) {
		if !refEnds(text, m[5]) {
			continue
		}
		target := ""
		if m[2] >= 0 {
			target = text[m[2]:m[3]]
		}
		all = append(all, candidate{m[0], target, text[m[4]:m[5]]})
	}
	if caps, _ := CapabilitiesOf(forge); caps.IssueRefSyntax == IssueRefHashOrGHPref {
		for _, m := range mentionGHPattern.FindAllStringSubmatchIndex(text, -1) {
			if refEnds(text, m[3]) {
				all = append(all, candidate{m[0], "", text[m[2]:m[3]]})
			}
		}
	}
	slices.SortStableFunc(all, func(a, b candidate) int { return cmp.Compare(a.at, b.at) })

	return all
}

// definitionsFrom finds the link definitions in text that start at or after at.
func definitionsFrom(text string, at int) [][]int {
	var found [][]int
	for _, m := range linkDefinitionPattern.FindAllStringSubmatchIndex(text, -1) {
		if m[0] >= at {
			found = append(found, m)
		}
	}

	return found
}

// blank replaces every match of pattern in text with spaces of the same
// length, so what is left keeps its places.
func blank(text string, pattern *regexp.Regexp) string {
	return pattern.ReplaceAllStringFunc(text, func(s string) string { return strings.Repeat(" ", len(s)) })
}

// clip cuts s to at most n bytes, back to the last whitespace (Unicode spaces
// too), so a reference or an address is never read half-written ("#12345"
// must not become "#12"). With no whitespace at all it cuts back to the last
// comma or semicolon outside any brackets instead, so "#1,#2," survives and a
// link is never cut in half, and to nothing when there is none. An anchor still
// open within maxAnchorText bytes of the cut loses its text, which the cut hid
// the end of: anything after its tag, references included.
func clip(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := cutBack(s, n, unicode.IsSpace)
	if cut < 0 {
		cut = lastOpenSeparator(s, n)
	}

	return dropOpenAnchor(s[:cut])
}

// maxAnchorText is how far past an opening tag the text of an anchor is
// assumed to run. An open anchor further back than this at the cut is a
// forgotten tag, not one the cut interrupted.
const maxAnchorText = 1 << 10

// maxBracketRun is how long a (...), [...] or <...> run may be before its
// opener is taken for a stray one. No address or tag in a description is
// longer.
const maxBracketRun = 1 << 10

// lastOpenSeparator finds the last comma or semicolon before n that is not
// inside a (...), [...] or <...> run, so a link or address is never cut at a
// comma in its own address. A run still open after maxBracketRun bytes is a
// stray opener, not an address, and stops hiding what follows. It returns 0
// when there is none.
func lastOpenSeparator(s string, n int) int {
	cut, depth, opened := 0, 0, 0
	for i, r := range s[:n] {
		if depth > 0 && i-opened > maxBracketRun {
			depth = 0
		}
		switch r {
		case '(', '[', '<':
			if depth == 0 {
				opened = i
			}
			depth++
		case ')', ']', '>':
			depth = max(depth-1, 0)
		case ',', ';':
			if depth == 0 {
				cut = i
			}
		}
	}

	return cut
}

// cutBack finds the last place at or before n where a rune matching cut
// starts, or -1.
func cutBack(s string, n int, cut func(rune) bool) int {
	for i := n; i > 0; i-- {
		if !utf8.RuneStart(s[i]) {
			continue
		}
		if r, _ := utf8.DecodeRuneInString(s[i:]); cut(r) {
			return i
		}
	}

	return -1
}

// dropOpenAnchor removes the text after the last opening <a ...> tag when no
// closing tag follows it and the tag is within maxAnchorText of the end. The
// tag itself stays, so its href still counts. It reads only the tail.
func dropOpenAnchor(s string) string {
	// Only the tail can hold a tag that close to the end, with room for the
	// tag itself (maxBracketRun, as for any tag).
	from := max(len(s)-maxAnchorText-maxBracketRun, 0)
	for from < len(s) && !utf8.RuneStart(s[from]) {
		from++
	}
	tail := s[from:]
	opens := anchorOpenPattern.FindAllStringIndex(tail, -1)
	if len(opens) == 0 {
		return s
	}
	last := opens[len(opens)-1]
	if len(tail)-last[1] > maxAnchorText || anchorClosePattern.MatchString(tail[last[1]:]) {
		return s
	}

	return s[:from+last[1]]
}

// blankAnchors blanks each <a ...>text</a>. An opening tag with no closing one
// before the next opening tag is left alone, so it can't swallow what follows.
func blankAnchors(text string) string {
	opens := anchorOpenPattern.FindAllStringIndex(text, -1)
	if len(opens) == 0 {
		return text
	}
	closes := anchorClosePattern.FindAllStringIndex(text, -1)
	out := []byte(text)
	next := 0
	for i, open := range opens {
		for next < len(closes) && closes[next][0] < open[1] {
			next++
		}
		if next == len(closes) {
			break
		}
		if i+1 < len(opens) && opens[i+1][0] < closes[next][0] {
			continue
		}
		for j := open[0]; j < closes[next][1]; j++ {
			if out[j] != '\n' {
				out[j] = ' '
			}
		}
		next++
	}

	return string(out)
}

// label is a link label as Markdown compares it: without case, with runs of
// whitespace as one space.
func label(s string) string {
	return strings.Join(strings.Fields(strings.ToLower(s)), " ")
}

// blankDefinedLinks blanks the links that a "[label]: target" line defines:
// [text][label], [label][] and a lone [label], and the definition lines. A
// bracket pair no definition names is plain text, as it is on the forge.
// definitions holds the submatch indexes of linkDefinitionPattern in text.
func blankDefinedLinks(text string, definitions [][]int) string {
	if len(definitions) == 0 {
		return text
	}
	defined := map[string]struct{}{}
	out := []byte(text)
	for _, m := range definitions {
		defined[label(text[m[2]:m[3]])] = struct{}{}
		for i := m[0]; i < m[1]; i++ {
			if out[i] != '\n' {
				out[i] = ' '
			}
		}
	}
	text = string(out)
	text = referenceLinkPattern.ReplaceAllStringFunc(text, func(s string) string {
		m := referenceLinkPattern.FindStringSubmatch(s)
		name := m[2]
		if name == "" {
			name = m[1]
		}
		if _, ok := defined[label(name)]; ok {
			return strings.Repeat(" ", len(s))
		}

		return s
	})

	return shortcutLinkPattern.ReplaceAllStringFunc(text, func(s string) string {
		if _, ok := defined[label(s[1:len(s)-1])]; ok {
			return strings.Repeat(" ", len(s))
		}

		return s
	})
}
