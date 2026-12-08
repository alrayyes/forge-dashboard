// What hiding puts in the details dialog's footer: the two Hide buttons of a
// pull request on the board, and for a hidden one a line saying so with its
// Restore (#6268). Built as elements, which is what the footer takes.
import { comesBack } from '../../hidden-pull-requests.js';

function node(tag: string, className: string, text: string): HTMLElement {
  const made = document.createElement(tag);
  made.className = className;
  made.textContent = text;
  return made;
}

function action(text: string, press: () => void): HTMLElement {
  const button = node('button', 'row-action', text) as HTMLButtonElement;
  button.type = 'button';
  button.addEventListener('click', press);
  return button;
}

export function hideButtons(hide: (days?: number) => void): HTMLElement[] {
  return [
    action('Hide this pull request', () => hide()),
    action('Hide for 7 days', () => hide(7)),
  ];
}

export type Footer = {
  status: HTMLElement | null;
  feedback: HTMLElement | null;
  option: null;
  actions: HTMLElement[];
};

export function emptyFooter(): Footer {
  return { status: null, feedback: null, option: null, actions: [] };
}

export function hiddenFooter(
  until: string | undefined,
  restore: () => void,
  failure?: string,
): Footer {
  const feedback = failure ? node('p', 'status-area', failure) : null;
  feedback?.setAttribute('role', 'alert');
  // A double click asks once; a refusal draws a new button. Not `disabled`,
  // which would drop focus while the server answers.
  let asked = false;
  const press = () => {
    if (asked) return;
    asked = true;
    restore();
  };
  return {
    status: node(
      'p',
      'status-area',
      `This pull request is hidden. ${comesBack(until)}.`,
    ),
    feedback,
    option: null,
    actions: [action('Restore this pull request', press)],
  };
}
