// The countdown on an armed confirm step waits while the pointer is over the
// group or keyboard focus is in it. Focus from the arming mouse click doesn't
// count (:focus-visible), or walking away from a clicked Merge would never
// time out. The CSS line pauses on the same two conditions. Takes the document
// and the page's own functions, so nothing here reaches into the page. The
// signal takes the listeners off again.
export function watchConfirmPause(
  doc: Pick<Document, 'addEventListener'>,
  arm: {
    inArmedGroup: (target: EventTarget | null) => boolean;
    armedGroup: () => Element | null;
    pause: () => void;
    resume: () => void;
  },
  signal?: AbortSignal,
): { read: () => void } {
  let hover = false;
  let focus = false;
  const apply = () => {
    if (hover || focus) arm.pause();
    else arm.resume();
  };
  doc.addEventListener(
    'pointerover',
    (e) => {
      if (!arm.inArmedGroup(e.target)) return;
      hover = true;
      apply();
    },
    { signal },
  );
  doc.addEventListener(
    'pointerout',
    (e) => {
      if (arm.inArmedGroup((e as PointerEvent).relatedTarget)) return;
      hover = false;
      apply();
    },
    { signal },
  );
  doc.addEventListener(
    'focusin',
    (e) => {
      const target = e.target as Element;
      if (!arm.inArmedGroup(target) || !target.matches(':focus-visible'))
        return;
      focus = true;
      apply();
    },
    { signal },
  );
  doc.addEventListener(
    'focusout',
    (e) => {
      if (arm.inArmedGroup((e as FocusEvent).relatedTarget)) return;
      focus = false;
      apply();
    },
    { signal },
  );
  // The group is read afresh when the rows are redrawn under it.
  return {
    read() {
      const group = arm.armedGroup();
      hover = Boolean(group?.matches(':hover'));
      focus = Boolean(group?.querySelector(':focus-visible'));
      apply();
    },
  };
}
