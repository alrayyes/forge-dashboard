// Chrome says once that the page can be installed, usually before anyone has
// opened Settings, so the event is kept from the moment the app loads (#6846).

type InstallEvent = Event & { prompt: () => Promise<unknown> };

export const installPrompt = $state<{ event: InstallEvent | null }>({
  event: null,
});

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt.event = event as InstallEvent;
  });
}

// An event can prompt only once.
export async function install() {
  const event = installPrompt.event;
  installPrompt.event = null;
  await event?.prompt();
}
