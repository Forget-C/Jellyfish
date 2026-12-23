type Edit = { x: number; y: number; previous?: Edit }
type Change = { before: string; after: string; left: number; right: number; outside?: boolean }

// Myers shortest edit path over Unicode code points. Bound both work and retained
// history. When texts diverge too far, leave the full drafts available unaligned.
export function textChanges(before: string, after: string, selectedRanges?: { start: number; end: number }[]) {
  const a = Array.from(before)
  const b = Array.from(after)
  const frontier = new Map<number, Edit>([[1, { x: 0, y: -1 }]])
  let budget = 2_000_000
  for (let distance = 0; distance <= 500; distance++) {
    for (let k = -distance; k <= distance; k += 2) {
      const down = frontier.get(k + 1)
      const across = frontier.get(k - 1)
      const insert = k === -distance || (k !== distance && across!.x < down!.x)
      const previous = insert ? down! : across!
      let x = previous.x + Number(!insert)
      let y = x - k
      while (x < a.length && y < b.length && a[x] === b[y]) {
        if (--budget < 0) return null
        x++
        y++
      }
      const end = { x, y, previous: distance ? previous : undefined }
      if (x === a.length && y === b.length) {
        const runs = segments(a, b, end)
        if (!selectedRanges) return runs
        // Only annotate a rejected draft. Authorisation is determined by the Worker.
        let start = 0
        for (const [i, run] of runs.entries()) {
          if (typeof run === 'string') {
            start += Array.from(run).length
            continue
          }
          const previous = runs[i - 1]
          const next = runs[i + 1]
          // An adjacent identical copy makes insertion/deletion attribution ambiguous.
          if (!run.before || !run.after) {
            const text = run.before || run.after
            const lastLine = text.startsWith('\n') ? text.slice(1) : ''
            if (typeof previous === 'string' && (previous.endsWith(text)
              || (lastLine && previous.endsWith(lastLine)))) return null
            if (typeof next === 'string' && next.startsWith(text)) return null
          }
          const stop = start + Array.from(run.before).length
          run.outside = !selectedRanges.some(range => range.start <= start && stop <= range.end)
          start = stop
        }
        return runs
      }
      frontier.set(k, end)
    }
  }
  return null
}

// Consecutive edits form one reading stop. Keep unchanged runs verbatim.
function segments(a: string[], b: string[], end: Edit) {
  const path: Edit[] = []
  for (let step: Edit | undefined = end; step; step = step.previous) path.push(step)
  const runs: (string | Change)[] = []
  let left = 1
  let right = 1
  const unchanged = (text: string) => {
    if (!text) return
    runs.push(text)
    const lines = text.split('\n').length - 1
    left += lines
    right += lines
  }
  unchanged(a.slice(0, path.pop()!.x).join(''))
  for (const { x, y, previous } of path.reverse()) {
    const insert = x - previous!.x < y - previous!.y
    let change = runs[runs.length - 1]
    if (!change || typeof change === 'string') {
      change = { before: '', after: '', left, right }
      runs.push(change)
    }
    if (insert) {
      change.after += b[previous!.y]
      if (b[previous!.y] === '\n') right++
    } else {
      change.before += a[previous!.x]
      if (a[previous!.x] === '\n') left++
    }
    unchanged(a.slice(previous!.x + Number(!insert), x).join(''))
  }
  return runs
}
