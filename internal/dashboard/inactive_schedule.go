package dashboard

// InactiveSchedule is a scheduled workflow the forge turned off because its
// repository saw no activity. Matches components.schemas.InactiveSchedule.
type InactiveSchedule struct {
	// Workflow is the workflow's file name.
	Workflow string `json:"workflow"`
	Name     string `json:"name"`
	// URL is the workflow's page on its forge, where it is turned on again.
	URL string `json:"url"`
	// HideID changes when the workflow is turned on, so a hide of it ends then.
	Hiding
}
