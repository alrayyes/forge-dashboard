package cronschedule_test

import (
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/cronschedule"
)

func at(t *testing.T, value string) time.Time {
	t.Helper()
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		t.Fatal(err)
	}

	return parsed
}

func TestNext(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name, cron, zone string
		dialect          cronschedule.Dialect
		after, want      string
	}{
		{"daily in UTC", "30 5 * * *", "", cronschedule.GitHub, "2026-03-01T05:30:00Z", "2026-03-02T05:30:00Z"},
		{"every fifteen minutes", "*/15 * * * *", "", cronschedule.GitHub, "2026-03-01T05:31:10Z", "2026-03-01T05:45:00Z"},
		{"range with a step", "0 8-18/5 * * *", "", cronschedule.GitHub, "2026-03-01T13:00:00Z", "2026-03-01T18:00:00Z"},
		{"list and weekday names", "0 0 * * mon,FRI", "", cronschedule.GitHub, "2026-12-29T00:00:00Z", "2027-01-01T00:00:00Z"},
		{"month names", "0 0 1 jun *", "", cronschedule.GitHub, "2026-07-01T00:00:00Z", "2027-06-01T00:00:00Z"},
		{"day of month or weekday when both are set", "0 0 13 * 5", "", cronschedule.GitHub, "2026-12-29T00:00:00Z", "2027-01-01T00:00:00Z"},
		{"day of month and any weekday", "0 0 13 * *", "", cronschedule.GitHub, "2026-12-29T00:00:00Z", "2027-01-13T00:00:00Z"},
		{"a leap day", "0 0 29 2 *", "", cronschedule.GitHub, "2026-12-29T00:00:00Z", "2028-02-29T00:00:00Z"},
		{"a time zone", "0 9 * * *", "Europe/Amsterdam", cronschedule.GitHub, "2026-03-01T00:00:00Z", "2026-03-01T08:00:00Z"},
		// Amsterdam jumps from 02:00 to 03:00 on 2027-03-28.
		{"GitHub runs a skipped time when the clock lands", "30 2 * * *", "Europe/Amsterdam", cronschedule.GitHub, "2027-03-27T12:00:00Z", "2027-03-28T01:00:00Z"},
		{"Forgejo skips a skipped time", "30 2 * * *", "Europe/Amsterdam", cronschedule.Forgejo, "2027-03-27T12:00:00Z", "2027-03-29T00:30:00Z"},
		// And back from 03:00 to 02:00 on 2027-10-31.
		{"GitHub runs a repeated time once", "30 2 * * *", "Europe/Amsterdam", cronschedule.GitHub, "2027-10-31T00:30:00Z", "2027-11-01T01:30:00Z"},
		{"Forgejo runs a repeated time twice", "30 2 * * *", "Europe/Amsterdam", cronschedule.Forgejo, "2027-10-31T00:30:00Z", "2027-10-31T01:30:00Z"},
		{"Forgejo takes a shorthand", "@daily", "", cronschedule.Forgejo, "2026-03-01T05:00:00Z", "2026-03-02T00:00:00Z"},
		{"Forgejo takes a zone in the line", "CRON_TZ=Europe/Amsterdam 0 9 * * *", "", cronschedule.Forgejo, "2026-03-01T00:00:00Z", "2026-03-01T08:00:00Z"},
		// Forgejo's library sets no limit on a step: only the start matches.
		{"Forgejo takes a step of the whole field", "0 */24 * * *", "", cronschedule.Forgejo, "2026-03-01T00:00:00Z", "2026-03-02T00:00:00Z"},
		{"Forgejo takes a step past the field", "*/60 * * * *", "", cronschedule.Forgejo, "2026-03-01T05:00:00Z", "2026-03-01T06:00:00Z"},
		{"Forgejo takes a step far past the field", "*/90 * * * *", "", cronschedule.Forgejo, "2026-03-01T05:00:00Z", "2026-03-01T06:00:00Z"},
		{"Forgejo takes the largest step", "5/9223372036854775807 * * * *", "", cronschedule.Forgejo, "2026-03-01T05:00:00Z", "2026-03-01T05:05:00Z"},
		// A step of one leaves a field open, so the weekday alone decides.
		{"Forgejo reads */1 as any day", "0 0 */1 * mon", "", cronschedule.Forgejo, "2026-12-29T00:00:00Z", "2027-01-04T00:00:00Z"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			schedule, err := cronschedule.Parse(tt.cron, tt.zone, tt.dialect)
			if err != nil {
				t.Fatal(err)
			}
			got, ok := schedule.Next(at(t, tt.after))
			if !ok || !got.Equal(at(t, tt.want)) {
				t.Errorf("next after %s = %s (%v), want %s", tt.after, got.UTC().Format(time.RFC3339), ok, tt.want)
			}
		})
	}
}

func TestNextOfADateThatNeverComes(t *testing.T) {
	t.Parallel()
	schedule, err := cronschedule.Parse("0 0 30 2 *", "", cronschedule.GitHub)
	if err != nil {
		t.Fatal(err)
	}
	if got, ok := schedule.Next(at(t, "2026-01-01T00:00:00Z")); ok {
		t.Errorf("next = %s, want none", got)
	}
}

func TestParseOfAnInterval(t *testing.T) {
	t.Parallel()
	for _, line := range []string{"@every 1h", "TZ=Europe/Amsterdam @every 1h30m"} {
		if _, err := cronschedule.Parse(line, "", cronschedule.Forgejo); !errors.Is(err, cronschedule.ErrNextUnknown) {
			t.Errorf("Parse(%q) = %v, want ErrNextUnknown", line, err)
		}
	}
}

func TestParseRefuses(t *testing.T) {
	t.Parallel()
	for name, tt := range map[string]struct {
		cron, zone string
		dialect    cronschedule.Dialect
	}{
		"empty":                        {"", "", cronschedule.GitHub},
		"four fields":                  {"0 0 * *", "", cronschedule.GitHub},
		"six fields":                   {"0 0 0 * * *", "", cronschedule.Forgejo},
		"a minute out of range":        {"60 0 * * *", "", cronschedule.GitHub},
		"a backwards range":            {"0 5-1 * * *", "", cronschedule.GitHub},
		"a step of nothing":            {"*/0 * * * *", "", cronschedule.GitHub},
		"words":                        {"every day at noon ok", "", cronschedule.GitHub},
		"a shorthand on GitHub":        {"@daily", "", cronschedule.GitHub},
		"a zone in the line on GitHub": {"TZ=UTC 0 0 * * *", "", cronschedule.GitHub},
		"an unknown zone":              {"0 0 * * *", "Mars/Olympus", cronschedule.GitHub},
		"the server's own zone":        {"0 0 * * *", "Local", cronschedule.GitHub},
		"a very long line":             {"0 0 * * " + string(make([]byte, 5000)), "", cronschedule.GitHub},
		"a step past the field":        {"*/90 * * * *", "", cronschedule.GitHub},
		"an interval that isn't one":   {"@every soon", "", cronschedule.Forgejo},
		"an interval on GitHub":        {"@every 1h", "", cronschedule.GitHub},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if _, err := cronschedule.Parse(tt.cron, tt.zone, tt.dialect); err == nil {
				t.Errorf("Parse(%q, %q) took it", tt.cron, tt.zone)
			}
		})
	}
}
