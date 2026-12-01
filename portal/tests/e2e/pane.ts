import type { Page } from '@playwright/test'

/**
 * Signed in, the window never scrolls: the shell is one viewport tall and
 * its content pane (`.shell-main`) is the only scroller. A `fullPage`
 * screenshot therefore sees one viewport; this makes the viewport as tall
 * as the pane's content first, so the whole page is in the picture.
 * Signed-out pages scroll the window and are left alone.
 */
export async function showWholePane(page: Page): Promise<void> {
  const height = await page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('.shell-main')
    return pane ? pane.scrollHeight : 0
  })
  const viewport = page.viewportSize()
  if (viewport && height > viewport.height) await page.setViewportSize({ width: viewport.width, height })
}
