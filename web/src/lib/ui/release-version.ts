// "chore(main): release 0.74.2" -> "0.74.2". Display only: whether a pull
// request is a release is the server's `kind`, not this.
export function releaseVersion(title: string): string {
  return /\brelease\s+v?(\d+\.\d+\.\d+\S*)/i.exec(title)?.[1] ?? '';
}
