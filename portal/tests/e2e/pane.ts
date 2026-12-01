import type { Page } from '@playwright/test'

/**
 * Signed in, the window never scrolls: the shell is one viewport tall and
 * its content pane (`.shell-main`) is the only scroller. A `fullPage`
 * screenshot therefore sees one viewport; this makes the viewport as tall
 * as the pane's content first, so the whole page is in the picture.
 * Signed-out pages scroll the window and are left alone.
 */
export async function showWholePane(page: Page): Promise<void> {
  // The pane's height settles after the page has rendered (lists and
  // checklists fill in a beat later; on a slow runner, after the fixed
  // wait). Measured once it has held for most of a second, so the picture's
  // height does not depend on how fast the machine is.
  const measure = () =>
    page.evaluate(() => document.querySelector<HTMLElement>('.shell-main')?.scrollHeight ?? 0)
  let height = await measure()
  for (let stable = 0, tries = 0; stable < 8 && tries < 60; tries++) {
    await page.waitForTimeout(100)
    const next = await measure()
    stable = next === height ? stable + 1 : 0
    height = next
  }
  const viewport = page.viewportSize()
  if (viewport && height > viewport.height) await page.setViewportSize({ width: viewport.width, height })
}
