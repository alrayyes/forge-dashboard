# Which image addresses work

An image in a description, comment or release note shows in the dialog through
the dashboard's server. The server decides which addresses it fetches.
Any other image shows as a link, or as its alt text when it can't be read.

## On GitHub

- An upload, as `github.com/user-attachments/...`. In a private repository the
  server reads the item to find the signed address.
- An address on `user-images.githubusercontent.com`, or on a public gist.
- A `raw.githubusercontent.com` link. In a private repository the server reads
  the file with your connection.
- A file in the repository the request names, which must be the one in the
  link, as `github.com/owner/repo/blob/<commit>/path/pic.webp?raw=true` or
  `github.com/owner/repo/raw/<commit>/path/pic.webp`. This works in a public
  or a private repository when your connection can read it.

## What shows as a link

- A `blob` address with no `?raw=true`. It is a page, not the file.
- A file in a different repository from the one the request names.
- A path with `..`, or a branch name with a slash. Use a commit id.
- A file over 8 MiB, or one that isn't a PNG, JPEG, GIF or WebP image.
- A file your connection can't read.
- Any other host.

## On Forgejo

Only images on the connected instance load. The server sends your sign-in's token
to that instance and nowhere else.

Next: [Read the pull request details](read-the-pull-request-details.md).
