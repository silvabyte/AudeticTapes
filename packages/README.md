# Vendored packages

## `open-doors/` — `@audetic/open-doors`

The public Open Doors contract between Audetic Takes sites and the apps that read them: manifest, catalog and link schemas, plus JSON fixtures. It is **owned by [Audetic Takes](https://github.com/silvabyte/AudeticTakes)** (`packages/open-doors` there).

Tapes keeps a byte-for-byte copy here so it installs, builds and deploys on its own, with no sibling checkout and no unpublished package to fetch. [`open-doors.lock.json`](./open-doors.lock.json) records where the copy came from (repository, ref, commit) and a SHA-256 over its files.

- **Never edit `open-doors/` here.** `bun run check:open-doors` (run in CI) fails if the copy differs from the lock.
- **To change the contract**, change it in Audetic Takes first (additive only, with a new fixture), then bring it over:

  ```sh
  bun run sync:open-doors                       # from ../AudeticTakes, whatever is checked out there
  bun run sync:open-doors -- --from ~/src/AudeticTakes
  bun run sync:open-doors -- --ref main         # shallow clone from GitHub
  ```

  Commit the copy and the updated lock together.

The current copy comes from the `evolution-neighbors` branch (Takes v0.5.0 Open Doors: Evolution and Neighbors), which hasn't reached `main` upstream yet. Once it does, re-sync with `--ref main`. Once `@audetic/open-doors` is published to npm, Tapes will depend on the published version and this folder goes away.
