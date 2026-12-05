// Where an image embedded in a pull request, issue or release is loaded from
// (#3405). The page never asks a forge or a third party for it: it asks this
// server, which fetches it with the saved token and passes the bytes on. The
// server decides which hosts it will fetch from and which addresses it signs
// (#5240); the page sends any absolute web address and, when the server
// refuses or fails one, falls back to a link to the original (image-fallback).

export type ImageSource = (src: string) => string | null;

// The issue, pull request or release the text belongs to. A private GitHub
// repository serves an attachment only at a signed address that the server
// finds in the item's rendered body, so it has to know which item that is
// (#3469).
export type ImageItem = {
  fullName: string;
  number?: number;
  tag?: string;
  // A comment's body is its own object with its own signed addresses, so the
  // server reads that comment, not the item (#3676).
  comment?: string;
};

// An absolute http(s) address with no user info. Nothing else is worth a
// request: the rest is text, never a link.
export function isWebAddress(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      (u.protocol === 'https:' || u.protocol === 'http:') &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
}

// `item` names the issue, pull request or release the text belongs to. It goes
// with every image: the server looks it up only for an address it signs.
export function imageSourceFor(forge: string, item?: ImageItem): ImageSource {
  const which = !item
    ? ''
    : item.comment !== undefined
      ? `comment=${encodeURIComponent(item.comment)}`
      : item.tag !== undefined
        ? `tag=${encodeURIComponent(item.tag)}`
        : `number=${item.number}`;
  const named = item
    ? `&fullName=${encodeURIComponent(item.fullName)}&${which}`
    : '';
  return (src) =>
    isWebAddress(src)
      ? `/api/v1/images?forge=${encodeURIComponent(forge)}&url=${encodeURIComponent(src)}${named}`
      : null;
}
