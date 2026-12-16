// Distances are measured from the eyes in multiples of the canvas size.
// A common divisor keeps distant, nearly horizontal targets near the horizon.
export function gazeTarget(dx, dy) {
  const distance = Math.hypot(0.31, dx, dy)
  return { x: dx / distance, y: dy / distance }
}
