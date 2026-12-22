import { chapterDeliveryRuntime } from './browser-runtime.mjs'

/** Register request listeners before loading any comparison fixture. */
export async function comparisonPage(name, port, apiPort, beforeNavigation) {
  const { origin, device, cleanup, output } = await chapterDeliveryRuntime({
    prefix: name + '-review-', port, apiPort, env: { CANVAS_TEST_CONTEXT: '1' },
  })
  console.log(output)
  try {
    const page = await device({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(4000)
    await beforeNavigation?.(page)
    await page.goto(origin + '/tests/' + name + 'Comparison.html')
    return { page, origin, cleanup }
  } catch (error) {
    await cleanup()
    throw error
  }
}
