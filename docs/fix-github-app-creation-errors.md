# Fix GitHub App creation errors

What to do when **Create a GitHub App** in Settings ends with a message. Each
line is what you see, then what to do.

- **"That link to create the app had expired or was not started here, so nothing
  was saved."** Open Settings and choose **Create a GitHub App** again. You have
  one hour from starting.
- **"GitHub did not create the app, so nothing was saved."** Start again. If it
  keeps failing, check that `RP_ORIGIN` is the board's real address.
- **"GitHub created the app but the board could not save it, so the board holds
  nothing."** Delete the app on its GitHub settings page (it has a Delete
  button), then start again.
- **"The app was created and saved, but the board could not switch to it at
  once, and it may already be in use."** The app is saved, so don't delete it.
  Check which app Settings shows, and save it again if it isn't in use.
- **"The board could not finish creating the app, so nothing was saved here.
  GitHub may still have created it."** Check your GitHub Apps. Delete the app
  there or [enter it by hand](use-a-github-app-you-already-have.md), then try
  again.
- **"The app was created and saved, but the board could not apply it yet."**
  Reload the page in a moment. If it still asks you to set up, start again.
- **"Something went wrong and nothing was saved. Try again."** Try again. The
  board had no more specific sentence for this failure.

If the message isn't here, see [Fix GitHub App start-up and sign-in
errors](fix-github-app-sign-in-errors.md).
