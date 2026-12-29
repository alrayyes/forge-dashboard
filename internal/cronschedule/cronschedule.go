// Package cronschedule works out when a workflow's cron line is due, the way
// the forge that runs it does. Neither forge says.
//
// GitHub takes five fields. Forgejo also takes shorthands such as "@daily" and
// a leading "CRON_TZ=". They differ where the clock changes too: GitHub runs a
// skipped time when the clock lands and a repeated one once, Forgejo leaves a
// skipped time out and runs a repeated one twice.
package cronschedule

import (
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // The answer mustn't depend on what the host has installed.
)

// Dialect is whose reading of a cron line to follow.
type Dialect int

// The forges' readings.
const (
	GitHub Dialect = iota
	Forgejo
)

const (
	// maxLine bounds a line read from a repository's file.
	maxLine = 1000
	// searchDays is how far ahead a time is looked for: past the eight years
	// there can be between two leap days.
	searchDays = 9 * 366
)

// ErrNextUnknown is for a line that Forgejo runs on an interval, "@every 1h".
// It is a sound line, but when it is next due depends on when Forgejo started
// counting, which it doesn't say.
var ErrNextUnknown = errors.New("this line runs on an interval, so its next time can't be worked out")

var (
	errFields = errors.New("a cron line has five fields: minute, hour, day of month, month and day of week")
	errField  = errors.New("a field has a value outside its range or one that can't be read")
	errZone   = errors.New("the time zone is not a known one")
)

var shorthands = map[string]string{
	"@yearly":   "0 0 1 1 *",
	"@annually": "0 0 1 1 *",
	"@monthly":  "0 0 1 * *",
	"@weekly":   "0 0 * * 0",
	"@daily":    "0 0 * * *",
	"@midnight": "0 0 * * *",
	"@hourly":   "0 * * * *",
}

type field struct {
	min, max int
	names    []string
}

var fields = [5]field{
	{min: 0, max: 59},
	{min: 0, max: 23},
	{min: 1, max: 31},
	{min: 1, max: 12, names: []string{"jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"}},
	{min: 0, max: 6, names: []string{"sun", "mon", "tue", "wed", "thu", "fri", "sat"}},
}

// Schedule is one parsed cron line. Each set holds a bit per value that matches.
type Schedule struct {
	minutes, hours, days, months, weekdays uint64
	// anyDay and anyWeekday say the field was left open. A day matches either
	// of the two when both are set.
	anyDay, anyWeekday bool
	zone               *time.Location
	dialect            Dialect
}

// Parse reads a cron line in a time zone, UTC when zone is empty.
func Parse(line, zone string, dialect Dialect) (Schedule, error) {
	if len(line) > maxLine {
		return Schedule{}, errFields
	}
	parts := strings.Fields(line)
	if dialect == Forgejo {
		parts, zone = forgejoParts(parts, zone)
	}
	interval := dialect == Forgejo && isInterval(parts)
	if !interval && len(parts) != len(fields) {
		return Schedule{}, errFields
	}
	location, err := location(zone)
	if err != nil {
		return Schedule{}, err
	}
	if interval {
		return Schedule{}, ErrNextUnknown
	}
	sets := [5]uint64{}
	for i, part := range parts {
		if sets[i], err = parseField(part, fields[i], dialect); err != nil {
			return Schedule{}, err
		}
	}

	return Schedule{
		minutes: sets[0], hours: sets[1], days: sets[2], months: sets[3], weekdays: sets[4],
		anyDay: open(parts[2], dialect), anyWeekday: open(parts[4], dialect),
		zone: location, dialect: dialect,
	}, nil
}

// forgejoParts takes the zone off the front of a line, which counts only where
// the file named none, and writes a shorthand out.
func forgejoParts(parts []string, zone string) ([]string, string) {
	if len(parts) > 0 {
		for _, prefix := range []string{"CRON_TZ=", "TZ="} {
			if named, ok := strings.CutPrefix(parts[0], prefix); ok {
				parts = parts[1:]
				if zone == "" {
					zone = named
				}

				break
			}
		}
	}
	if len(parts) == 1 {
		if long, ok := shorthands[parts[0]]; ok {
			parts = strings.Fields(long)
		}
	}

	return parts, zone
}

func location(zone string) (*time.Location, error) {
	switch zone {
	case "":
		return time.UTC, nil
	case "Local":
		return nil, errZone
	}
	loaded, err := time.LoadLocation(zone)
	if err != nil {
		return nil, errZone
	}

	return loaded, nil
}

func isInterval(parts []string) bool {
	if len(parts) != 2 || parts[0] != "@every" {
		return false
	}
	_, err := time.ParseDuration(parts[1])

	return err == nil
}

func wildcard(span string) bool { return span == "*" || span == "?" }

// open says a field was left open. Forgejo also counts a list with a "*" in
// it, and a step of one.
func open(part string, dialect Dialect) bool {
	if dialect == GitHub {
		return wildcard(part)
	}
	for item := range strings.SplitSeq(part, ",") {
		span, every, stepped := strings.Cut(item, "/")
		if step, err := strconv.Atoi(every); wildcard(span) && (!stepped || err == nil && step == 1) {
			return true
		}
	}

	return false
}

func parseField(part string, f field, dialect Dialect) (uint64, error) {
	var set uint64
	for item := range strings.SplitSeq(part, ",") {
		low, high, step, err := parseItem(item, f, dialect)
		if err != nil {
			return 0, err
		}
		for v := low; v <= high; v += step {
			set |= 1 << v
		}
	}

	return set, nil
}

// parseItem reads one "*", "a", "a-b" item with an optional "/step". "a/step"
// runs from a to the field's end. Forgejo takes a step of any size, where only
// the start then matches.
func parseItem(item string, f field, dialect Dialect) (low, high, step int, err error) {
	span, every, stepped := strings.Cut(item, "/")
	step = 1
	if stepped {
		if step, err = strconv.Atoi(every); err != nil || step < 1 || dialect == GitHub && step > f.max {
			return 0, 0, 0, errField
		}
		// Past the field's end is all the same, and small enough to add.
		step = min(step, f.max+1)
	}
	if wildcard(span) {
		return f.min, f.max, step, nil
	}
	from, to, ranged := strings.Cut(span, "-")
	low, ok := value(from, f)
	high = low
	switch {
	case ranged:
		var okHigh bool
		high, okHigh = value(to, f)
		ok = ok && okHigh
	case stepped:
		high = f.max
	}
	if !ok || high < low {
		return 0, 0, 0, errField
	}

	return low, high, step, nil
}

func value(text string, f field) (int, bool) {
	if i := slices.Index(f.names, strings.ToLower(text)); i >= 0 {
		return i + f.min, true
	}
	v, err := strconv.Atoi(text)

	return v, err == nil && v >= f.min && v <= f.max
}

func has(set uint64, v int) bool { return set&(1<<v) != 0 }

// Next is the first time the schedule is due after after. It reports false for
// a date that never comes, such as 30 February.
func (s Schedule) Next(after time.Time) (time.Time, bool) {
	local := after.In(s.zone)
	// A day back, so a clock change can't hide a time.
	day := time.Date(local.Year(), local.Month(), local.Day()-1, 0, 0, 0, 0, time.UTC)
	for range searchDays {
		if s.matchesDate(day) {
			if next, ok := s.firstOn(day, after); ok {
				return next, true
			}
		}
		day = day.AddDate(0, 0, 1)
	}

	return time.Time{}, false
}

// Between is the times the schedule is due after after, up to and including
// until, oldest first and at most limit of them.
func (s Schedule) Between(after, until time.Time, limit int) []time.Time {
	var found []time.Time
	local, last := after.In(s.zone), until.In(s.zone)
	// A day either side, so a clock change can't hide a time.
	day := time.Date(local.Year(), local.Month(), local.Day()-1, 0, 0, 0, 0, time.UTC)
	end := time.Date(last.Year(), last.Month(), last.Day()+1, 0, 0, 0, 0, time.UTC)
	// Whole days at a time: a day's times aren't found in order.
	for ; len(found) < limit && !day.After(end); day = day.AddDate(0, 0, 1) {
		if !s.matchesDate(day) {
			continue
		}
		for _, offset := range s.wallTimes() {
			for _, at := range s.instants(day.Add(offset)) {
				if at.After(after) && !at.After(until) {
					found = append(found, at)
				}
			}
		}
		slices.SortFunc(found, time.Time.Compare)
		found = slices.CompactFunc(found, time.Time.Equal)
	}

	return found[:min(len(found), limit)]
}

func (s Schedule) matchesDate(day time.Time) bool {
	if !has(s.months, int(day.Month())) {
		return false
	}
	dom, dow := has(s.days, day.Day()), has(s.weekdays, int(day.Weekday()))
	if !s.anyDay && !s.anyWeekday {
		return dom || dow
	}

	return dom && dow
}

// firstOn is the earliest instant after after that one of day's wall clock
// times stands for. day is a date written in UTC.
func (s Schedule) firstOn(day, after time.Time) (time.Time, bool) {
	var first time.Time
	for _, offset := range s.wallTimes() {
		for _, at := range s.instants(day.Add(offset)) {
			if at.After(after) && (first.IsZero() || at.Before(first)) {
				first = at
			}
		}
	}

	return first, !first.IsZero()
}

// wallTimes are the times of a day the line names, from its midnight.
func (s Schedule) wallTimes() []time.Duration {
	var times []time.Duration
	for hour := range 24 {
		if !has(s.hours, hour) {
			continue
		}
		for minute := range 60 {
			if has(s.minutes, minute) {
				times = append(times, time.Duration(hour)*time.Hour+time.Duration(minute)*time.Minute)
			}
		}
	}

	return times
}

// instants are when the dialect runs the wall clock time written in wall.
func (s Schedule) instants(wall time.Time) []time.Time {
	var found []time.Time
	before := wall.Add(-24 * time.Hour).In(s.zone)
	_, earlier := before.Zone()
	_, later := wall.Add(24 * time.Hour).In(s.zone).Zone()
	for _, offset := range []int{earlier, later} {
		at := wall.Add(-time.Duration(offset) * time.Second)
		local := at.In(s.zone)
		if local.Hour() == wall.Hour() && local.Minute() == wall.Minute() && !slices.ContainsFunc(found, at.Equal) {
			found = append(found, at)
		}
	}
	slices.SortFunc(found, time.Time.Compare)
	switch {
	case len(found) == 0 && s.dialect == GitHub:
		// The clock skipped it: it runs when the clock lands.
		if _, lands := before.ZoneBounds(); !lands.IsZero() {
			found = []time.Time{lands}
		}
	case len(found) > 1 && s.dialect == GitHub:
		found = found[:1]
	}

	return found
}
