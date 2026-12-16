/** Which key a public-key line is: its type and key data. The comment after them
 *  is only a label, and the same key can carry a different one elsewhere. */
export function sshKeyIdentity(line: string): string {
  return line.trim().split(/\s+/).slice(0, 2).join(" ");
}
