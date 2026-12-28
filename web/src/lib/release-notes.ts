// Releases moved over from GitLab end their notes with a line saying so, after
// a rule. The header's byline already names the author, so the dialog leaves
// both out. Only that exact wording at the very end is cut.
const MIGRATION_FOOTER =
  /(?:^|\r?\n)---[ \t]*\r?\n(?:[ \t]*\r?\n)*Released on GitLab as \[[^[\]\r\n]+\] on \d{4}-\d{2}-\d{2} by @[\w.-]+\.[ \t\r\n]*$/;

export function withoutMigrationFooter(notes: string): string {
  return MIGRATION_FOOTER.test(notes)
    ? notes.replace(MIGRATION_FOOTER, '').trimEnd()
    : notes;
}
