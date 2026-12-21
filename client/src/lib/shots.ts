// The click screenshots of a flow video (components/flowVideos/ShotSteps.tsx).

// The screenshot being shown at `seconds` into the video: the last one whose click has
// happened. -1 before the first. `shots` are in the order they happened.
export function activeShot(shots: { atMs: number }[], seconds: number): number {
  let found = -1
  shots.forEach((shot, i) => {
    if (shot.atMs / 1000 <= seconds) found = i
  })
  return found
}
