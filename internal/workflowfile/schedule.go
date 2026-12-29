package workflowfile

import (
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"go.yaml.in/yaml/v3"
)

// maxSchedules bounds how many lines one workflow puts into a listing.
const maxSchedules = 20

// ParseSchedule reads a workflow file, and reports false for one with no
// schedule, including one that isn't readable YAML.
func ParseSchedule(file string, content []byte) (dashboard.WorkflowSchedule, bool) {
	var doc yaml.Node
	if err := yaml.Unmarshal(content, &doc); err != nil || len(doc.Content) == 0 {
		return dashboard.WorkflowSchedule{}, false
	}
	root := resolve(doc.Content[0])
	on := mappingValue(root, "on")
	lines := cronLines(mappingValue(on, "schedule"))
	if len(lines) == 0 {
		return dashboard.WorkflowSchedule{}, false
	}
	_, dispatchable := dispatchTrigger(on)
	wf := dashboard.WorkflowSchedule{File: file, Name: cut(text(mappingValue(root, "name")), maxValue), Schedules: lines, Dispatchable: dispatchable}
	if wf.Name == "" {
		wf.Name = file
	}

	return wf, true
}

// cronLines keeps a line it can't use, empty, so it is reported as unreadable.
func cronLines(declared *yaml.Node) []dashboard.CronLine {
	if declared == nil || declared.Kind != yaml.SequenceNode {
		return nil
	}
	var lines []dashboard.CronLine
	for _, n := range declared.Content {
		if len(lines) == maxSchedules {
			break
		}
		n = resolve(n)
		lines = append(lines, dashboard.CronLine{
			Cron:     whole(text(mappingValue(n, "cron"))),
			Timezone: whole(text(mappingValue(n, "timezone"))),
		})
	}

	return lines
}
