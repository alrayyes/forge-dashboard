package dashboard

import "time"

// ListRereadAfter is how old the last read of a repository's releases or
// milestones may get before it is read again. A forge doesn't send a lost
// delivery again, so this bounds how long a release or milestone deleted on it
// stays listed.
const ListRereadAfter = 6 * time.Hour
