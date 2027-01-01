// Which answer to a list read may still be drawn (#9287). A read can answer
// after the stream has said something newer, and drawing it would bring back
// what is gone. A stream `subject` event carries no time to compare, so the
// order the two arrive in decides.

export function createReadOrder() {
  let asks = 0;
  // The newest ask, or stream message, whose rows are on the page.
  let drawn = 0;
  return {
    // Call when a read is asked, and what it returns when the read answers:
    // false means something newer is already drawn.
    asked() {
      const mine = ++asks;
      return () => {
        if (mine <= drawn) return false;
        drawn = mine;
        return true;
      };
    },
    streamed() {
      drawn = ++asks;
    },
  };
}
