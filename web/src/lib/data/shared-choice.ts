// The one rule for a filter with nothing picked: when every result has the same
// one value in it, that value is shown as selected in place of "All". It is only
// drawn: nothing is saved and the list does not change (#8585).

// The one choice that holds all `total` results. `counts` leaves "All" out.
// Undefined without results, or when none or several choices hold them all.
export function sharedChoice<V extends string>(
  counts: Partial<Record<V, number>>,
  total: number,
): V | undefined {
  if (total === 0) return;
  const common = (Object.keys(counts) as V[]).filter(
    (v) => counts[v] === total,
  );
  return common.length === 1 ? common[0] : undefined;
}

export type ChoiceGroup<V extends string> = {
  // The value shown in place of "All", which is hidden while there is one.
  shared: V | undefined;
  pressed: (value: V) => boolean;
  // Saves a press, unless it is on the shared value, which is no pick.
  press: (value: V, save: (value: V) => void) => void;
};

// A filter group as drawn. `counts[all]` is how many results there are.
export function choiceGroup<V extends string>(
  picked: NoInfer<V>,
  all: NoInfer<V>,
  counts: Partial<Record<V, number>>,
): ChoiceGroup<V> {
  const { [all]: total = 0, ...choices } = counts;
  const shared =
    picked === all
      ? sharedChoice(choices as Partial<Record<V, number>>, total as number)
      : undefined;
  return {
    shared,
    pressed: (value) => value === (shared ?? picked),
    press: (value, save) => {
      if (value !== shared) save(value);
    },
  };
}

// The Forge group over a page's results, "All" being ''.
export function forgeChoice(
  picked: string,
  results: readonly { forge: string }[],
): ChoiceGroup<string> {
  const counts: Record<string, number> = { '': results.length };
  for (const { forge } of results) counts[forge] = (counts[forge] ?? 0) + 1;
  return choiceGroup<string>(picked, '', counts);
}
