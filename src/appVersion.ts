// NOTE: Vite replaces __APP_VERSION__ at build time. Vitest uses its own
// config without that define, so the typeof guard keeps tests from throwing.
export const appVersion: string =
  typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'

export const sourceUrl = 'https://github.com/silvabyte/AudeticTapes'
export const changelogUrl = `${sourceUrl}/blob/main/CHANGELOG.md`
