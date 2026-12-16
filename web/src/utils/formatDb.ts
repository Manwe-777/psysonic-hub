/** A gain in dB for a label: "+3.5", "0", "-12". */
export function formatDb(db: number): string {
  const rounded = Math.round(db * 10) / 10;
  return rounded > 0 ? `+${rounded}` : String(rounded);
}
