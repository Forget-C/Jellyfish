;(() => {
  const endpoint = document.currentScript.dataset.endpoint.replace(/\/$/, '')
  const track = (name, data) => window.umami?.track(name, data)
  const post = path => {
    if (endpoint) {
      fetch(endpoint + path, {
        method: 'POST', keepalive: true, credentials: 'omit', referrerPolicy: 'origin',
      }).catch(() => {}) // Analytics must never block navigation.
    }
  }

  const send = (action, slot) => post('/e/' + action + '/' + encodeURIComponent(slot.dataset.slot))
  const section = document.currentScript.dataset.section || 'other'
  post('/web/view/' + section)
  const lastClick = new WeakMap()
  function click(event) {
    if (event.target.closest('.hextra-code-copy-btn')) {
      track('code_copy_click')
      return
    }
    const link = event.target.closest('a[href]')
    if (!link) return
    const slot = link.closest('[data-slot]')
    if (slot) {
      const now = performance.now()
      if (now - (lastClick.get(slot) ?? -Infinity) < 1000) return
      lastClick.set(slot, now)
      send('click', slot)
      return
    }
    if (!['http:', 'https:', 'mailto:'].includes(link.protocol)) return
    const target = link.protocol === 'mailto:' ? 'email' :
      link.origin === location.origin ? link.pathname + link.hash : link.hostname
    post('/web/click/' + section)
    track('link_click', { target: target.slice(0, 180) })
  }
  document.addEventListener('click', click, true)
  document.addEventListener('auxclick', event => { if (event.button === 1) click(event) }, true)
  for (const type of ['play', 'ended']) {
    document.addEventListener(type, event => {
      if (event.target.tagName === 'VIDEO') track('video_' + type, { video: event.target.ariaLabel || 'demo' })
    }, true)
  }

  if (!endpoint || !window.IntersectionObserver) return
  for (const slot of document.querySelectorAll('[data-slot]')) {
    let timer
    // Reobserve after a background tab becomes visible to restart the full second.
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        clearTimeout(timer)
        if (entry.intersectionRatio < 0.5 || document.hidden) continue
        timer = setTimeout(() => {
          if (document.hidden || !slot.isConnected) return
          observer.disconnect()
          document.removeEventListener('visibilitychange', reset)
          send('impression', slot)
        }, 1000)
      }
    }, { threshold: 0.5 })
    function reset() {
      clearTimeout(timer)
      observer.disconnect()
      if (!document.hidden) observer.observe(slot)
    }
    document.addEventListener('visibilitychange', reset)
    reset()
  }
})()
