// The row's one pill: the leaked secrets first, then the vulnerability reports,
// then whatever the advisories pill says, so a repository with several kinds
// gets one pill, not one each. The words carry the urgency, never only a
// colour.

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function alertPillText(
  own: { secrets: number; reports: number },
  advisories?: string,
): string {
  const parts: string[] = [];
  if (own.secrets > 0)
    parts.push(
      `${own.secrets} leaked ${plural(own.secrets, 'secret', 'secrets')}`,
    );
  if (own.reports > 0)
    parts.push(
      `${own.reports} vulnerability ${plural(own.reports, 'report', 'reports')}`,
    );
  if (advisories) parts.push(advisories);
  return parts.join(', ');
}
