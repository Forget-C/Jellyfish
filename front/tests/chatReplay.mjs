// Break only browser delivery. The provider and the server's event log remain untouched.
export function installReplayFaults() {
  const request = window.fetch
  window.fetch = async (...args) => {
    const response = await request(...args)
    if (!response.headers.get('content-type')?.startsWith('text/event-stream')) return response
    window.eventsReady = true
    let pending = ''
    const frames = new TransformStream({
      transform(chunk, controller) {
        pending += chunk
        const complete = pending.split(/\r?\n\r?\n/)
        pending = complete.pop()
        for (const frame of complete) {
          const data = frame.split(/\r?\n/).find(line => line.startsWith('data: '))
          const event = data && JSON.parse(data.slice(6))
          const key = 'missed-' + event?.type
          if (['tool.completed', 'turn.completed'].includes(event?.type) && !sessionStorage.getItem(key)) {
            sessionStorage.setItem(key, String(event.cursor))
            controller.terminate()
            return
          }
          controller.enqueue(frame + '\n\n')
          if (event?.type === 'message.updated') {
            controller.enqueue(frame + '\n\n')
            sessionStorage.setItem('duplicate', String(event.cursor))
          }
        }
      },
    })
    return new Response(response.body.pipeThrough(new TextDecoderStream()).pipeThrough(frames)
      .pipeThrough(new TextEncoderStream()), { headers: response.headers })
  }
}
