/** Single-quote a value for safe embedding in generated bash. */
export function shq(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}
