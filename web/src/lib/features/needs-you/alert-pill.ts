// The row's one pill: the leaked secrets first, then the vulnerability reports,
// then the code scanning alerts, then whatever the advisories pill says, so a
// repository with several kinds gets one pill, not one each. The words carry
// the urgency, never only a colour.

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function alertPillText(
  own: { secrets: number; reports: number; code: number },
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
  if (own.code > 0)
    parts.push(
      `${own.code} code scanning ${plural(own.code, 'alert', 'alerts')}`,
    );
  if (advisories) parts.push(advisories);
  return parts.join(', ');
}
