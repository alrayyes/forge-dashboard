// What a list the filters emptied says and offers (#6126). The filters build it
// and lib/ui draws it.

export type EmptyCause = {
  // What is set, as the chips say it: "CI Failing".
  label: string;
  // Said alone when this is the only thing set: "Nothing is failing".
  nothing?: string;
  // Said instead of anything else: this cause's answer isn't known.
  unread?: string;
  // The button's text.
  reset: string;
  clear: () => void;
  // Where focus goes once it is cleared, when the control is on screen.
  focus?: () => HTMLElement | null;
};

export type EmptyView = { text: string; resets: EmptyCause[] };
