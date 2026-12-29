// Smoke tests for the fan's main paths, against the fake Takes sites in
// scripts/fake-takes.ts: The Wrens (:8701, an Evolution song, friends
// Moth Choir), Moth Choir (:8702) and Lark & Low (:8703, two hops out).

import { type Page, type Route, expect, test } from '@playwright/test'

import { toCode } from '../src/shared/mix'

const WRENS = 'http://localhost:8701'
const MOTH = 'http://localhost:8702'

const siteLink = (origin: string): string =>
  `/c?site=${encodeURIComponent(origin)}`

// Every request to the fake artist sites fails, as when they're down or
// the phone has no signal. The app itself still loads.
const takeSitesDown = async (page: Page): Promise<void> => {
  await page.route(/^http:\/\/localhost:870\d\//, (route: Route) =>
    route.abort(),
  )
}

const openTidelines = async (page: Page): Promise<void> => {
  await page.goto(siteLink(WRENS))
  await button(page, /^\+ Collect tape$/i).click()
  await page.getByRole('link', { name: /^shelf$/i }).click()
  await page.getByRole('link', { name: 'Tidelines, The Wrens' }).click()
}

const saveOffline = async (page: Page): Promise<void> => {
  await button(page, /Save offline/i).click()
  await expect(page.getByText(/✓ Offline/i)).toBeVisible()
}

// Songs stay loading until the returned function is called.
const holdAudio = async (page: Page): Promise<() => void> => {
  const gate = { open: (): void => undefined }
  const opened = new Promise<void>(resolve => {
    gate.open = resolve
  })
  await page.route(/\/audio$/, async (route: Route) => {
    await opened
    await route.continue()
  })
  return () => gate.open()
}

const button = (page: Page, name: RegExp) => page.getByRole('button', { name })

// The player is playing when its seek bar moves past zero.
const expectPlaying = async (page: Page, title: string): Promise<void> => {
  const player = page.getByRole('region', { name: 'Player' })
  await expect(player).toContainText(title)
  await expect(player.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect
    .poll(
      async () =>
        Number(await player.getByRole('slider', { name: 'Seek' }).inputValue()),
      { timeout: 10_000 },
    )
    .toBeGreaterThan(0)
}

test('follow an artist, collect their album and play it', async ({ page }) => {
  await page.goto(siteLink(WRENS))
  await expect(
    page.getByRole('heading', { name: 'The Wrens', level: 1 }),
  ).toBeVisible()
  await expect(page.getByText('1 album · 0 singles')).toBeVisible()

  await button(page, /^\+ Follow$/i).click()
  await expect(button(page, /^✓ Following$/i)).toBeVisible()
  await button(page, /^\+ Collect tape$/i).click()

  await page.getByRole('link', { name: /^shelf$/i }).click()
  const spine = page.getByRole('link', { name: 'Tidelines, The Wrens' })
  await expect(spine).toBeVisible()
  await spine.click()

  await expect(page.getByRole('heading', { name: 'Tidelines' })).toBeVisible()
  await expect(button(page, /Sea Glass Heart/)).toBeDisabled()
  await button(page, /^▶ Play$/i).click()
  await expectPlaying(page, 'Harbor Lights')
})

test('an Evolution tape lists every take the artist shared', async ({
  page,
}) => {
  await page.goto(siteLink(WRENS))
  await page.getByRole('link', { name: /Evolution: 3 takes/ }).click()
  await expect(page.getByText(/Evolution · 3\stakes/i)).toBeVisible()
  await expect(button(page, /TK 01/)).toBeVisible()
  await expect(button(page, /TK 03.*the released take/)).toBeVisible()
})

test('Explore walks the webring two hops from who you follow', async ({
  page,
}) => {
  await page.goto(siteLink(WRENS))
  await button(page, /^\+ Follow$/i).click()
  await page.getByRole('link', { name: /^explore$/i }).click()
  await expect(page.getByText('Moth Choir', { exact: true })).toBeVisible()
  await expect(page.getByText('Lark & Low', { exact: true })).toBeVisible()
})

test('a tape saved offline plays when the artist’s site is down', async ({
  page,
}) => {
  await openTidelines(page)
  await saveOffline(page)

  await takeSitesDown(page)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Tidelines' })).toBeVisible()
  await button(page, /^▶ Play$/i).click()
  await expectPlaying(page, 'Harbor Lights')
})

test('a mix saved offline names and plays its songs when the sites are down', async ({
  page,
}) => {
  const code = toCode({
    title: 'Harbour nights',
    curator: 'QA',
    passedBy: [],
    entries: [
      { site: WRENS, song: 'undertow' },
      { site: MOTH, song: 'lantern' },
    ],
  })
  await page.goto(`/m#${code}`)
  await expect(button(page, /Undertow.*The Wrens/)).toBeVisible()
  await saveOffline(page)

  await takeSitesDown(page)
  await page.reload()
  await expect(button(page, /Undertow.*The Wrens/)).toBeVisible()
  await expect(button(page, /Lantern.*Moth Choir/)).toBeVisible()
  await button(page, /^▶ Play$/i).click()
  await expectPlaying(page, 'Undertow')
})

test('one visit is enough to open Tapes and play a saved tape with no connection', async ({
  page,
  context,
}) => {
  await openTidelines(page)
  await saveOffline(page)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Tidelines' })).toBeVisible()
  await button(page, /^▶ Play$/i).click()
  await expectPlaying(page, 'Harbor Lights')
})

test('pausing a song that is still loading isn’t an error, and ▶ picks it up', async ({
  page,
}) => {
  const letAudioLoad = await holdAudio(page)
  await openTidelines(page)
  const player = page.getByRole('region', { name: 'Player' })
  await button(page, /^▶ Play$/i).click()
  await player.getByRole('button', { name: 'Pause' }).click()
  await expect(
    player.getByRole('button', { name: 'Play', exact: true }),
  ).toBeVisible()
  await expect(player).toContainText('The Wrens · Tidelines')

  letAudioLoad()
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expectPlaying(page, 'Harbor Lights')
})

test('⏮ while a song is loading leaves the seek bar moving', async ({
  page,
}) => {
  const letAudioLoad = await holdAudio(page)
  await openTidelines(page)
  await button(page, /^▶ Play$/i).click()
  await button(page, /^Previous$/).click()
  letAudioLoad()
  await expectPlaying(page, 'Harbor Lights')
})

test('saved songs and the shelf survive the browser dropping its storage connections', async ({
  page,
}) => {
  // iOS does this to apps in the background. A closed connection throws on
  // every use, as a dropped one does.
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (...args) {
      const request = open.apply(this, args)
      request.addEventListener('success', () =>
        window.addEventListener('drop-storage', () => request.result.close(), {
          once: true,
        }),
      )
      return request
    }
  })
  await openTidelines(page)
  await saveOffline(page)
  await takeSitesDown(page)
  await page.evaluate(() => window.dispatchEvent(new Event('drop-storage')))

  await button(page, /^▶ Play$/i).click()
  await expectPlaying(page, 'Harbor Lights')
  await button(page, /^Close player$/).click()
  await button(page, /✓ On shelf/i).click()
  await expect(button(page, /^\+ Collect$/i)).toBeVisible()
})
