// Keeps the vendored @audetic/open-doors contract package honest.
//
// Tapes builds and deploys on its own, so it carries a byte-for-byte copy of
// `packages/open-doors` from Audetic Takes, where the contract is owned.
// `packages/open-doors.lock.json` records where the copy came from and a
// SHA-256 over its files.
//
//   bun scripts/open-doors.ts check
//       Recomputes the hash of packages/open-doors and compares it with the
//       lock. Offline; CI runs it so nobody edits the copy by hand.
//
//   bun scripts/open-doors.ts sync [--from <path>] [--ref <ref>]
//       Replaces the copy and rewrites the lock. With --from (default
//       ../AudeticTakes when it exists, and no --ref given) it copies from a
//       local Takes checkout at whatever is checked out there. With --ref
//       (default main) it shallow-clones github.com/silvabyte/AudeticTakes.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'

const REPOSITORY = 'https://github.com/silvabyte/AudeticTakes'
const PACKAGE_PATH = 'packages/open-doors'
const TARGET = resolve(PACKAGE_PATH)
const LOCK = resolve('packages/open-doors.lock.json')
const IGNORED = new Set(['node_modules', '.DS_Store'])

interface Lock {
  readonly repository: string
  readonly path: string
  readonly ref: string
  readonly commit: string
  readonly sha256: string
  readonly note?: string
}

const listFiles = (dir: string): Array<string> =>
  readdirSync(dir)
    .filter(name => !IGNORED.has(name))
    .flatMap(name => {
      const full = join(dir, name)
      return statSync(full).isDirectory() ? listFiles(full) : [full]
    })

// A hash of the tree: every file's relative path and contents, in sorted
// path order, so it changes when any file is added, removed, renamed or
// edited.
export const hashTree = (dir: string): string => {
  const hash = createHash('sha256')
  listFiles(dir)
    .map(file => relative(dir, file).split('\\').join('/'))
    .sort()
    .forEach(path => {
      const bytes = readFileSync(join(dir, path))
      hash.update(`${path}\0${bytes.byteLength}\0`)
      hash.update(bytes)
    })
  return hash.digest('hex')
}

const readLock = (): Lock => {
  const parsed: unknown = JSON.parse(readFileSync(LOCK, 'utf8'))
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('sha256' in parsed) ||
    typeof parsed.sha256 !== 'string' ||
    !('commit' in parsed) ||
    typeof parsed.commit !== 'string' ||
    !('ref' in parsed) ||
    typeof parsed.ref !== 'string'
  ) {
    throw new Error(`${LOCK} is not a valid lock file.`)
  }
  return {
    repository: REPOSITORY,
    path: PACKAGE_PATH,
    ref: parsed.ref,
    commit: parsed.commit,
    sha256: parsed.sha256,
  }
}

const git = (cwd: string, args: Array<string>): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim()

const flag = (args: Array<string>, name: string): string | undefined => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

const check = (): void => {
  const lock = readLock()
  const actual = hashTree(TARGET)
  if (actual !== lock.sha256) {
    console.error(
      [
        `✗ ${PACKAGE_PATH} does not match packages/open-doors.lock.json.`,
        `  expected ${lock.sha256}`,
        `  actual   ${actual}`,
        '  The contract is owned by Audetic Takes. Change it there first, then',
        '  run `bun run sync:open-doors` here. Never edit the copy by hand.',
      ].join('\n'),
    )
    process.exit(1)
  }
  console.log(
    `✓ ${PACKAGE_PATH} matches ${lock.repository}@${lock.commit.slice(0, 7)} (${lock.ref}).`,
  )
}

const copyFrom = (source: string): void => {
  const from = join(source, PACKAGE_PATH)
  if (!existsSync(from)) {
    throw new Error(`${from} does not exist.`)
  }
  rmSync(TARGET, { recursive: true, force: true })
  cpSync(from, TARGET, {
    recursive: true,
    filter: path => !IGNORED.has(path.split(/[\\/]/).pop() ?? ''),
  })
}

const sync = (args: Array<string>): void => {
  const maybeRef = flag(args, '--ref')
  const localFrom =
    flag(args, '--from') ??
    (maybeRef === undefined ? '../AudeticTakes' : undefined)
  const writeLock = (ref: string, commit: string) => {
    const lock: Lock = {
      repository: REPOSITORY,
      path: PACKAGE_PATH,
      ref,
      commit,
      sha256: hashTree(TARGET),
    }
    writeFileSync(LOCK, `${JSON.stringify(lock, null, 2)}\n`)
    console.log(
      `✓ Vendored ${PACKAGE_PATH} from ${ref} @ ${commit.slice(0, 7)}.`,
    )
  }

  if (localFrom !== undefined && existsSync(localFrom)) {
    const source = resolve(localFrom)
    copyFrom(source)
    writeLock(
      git(source, ['rev-parse', '--abbrev-ref', 'HEAD']),
      git(source, ['rev-parse', 'HEAD']),
    )
    return
  }

  const ref = maybeRef ?? 'main'
  const scratch = mkdtempSync(join(tmpdir(), 'open-doors-'))
  try {
    git(scratch, ['init', '--quiet'])
    git(scratch, ['remote', 'add', 'origin', REPOSITORY])
    git(scratch, ['sparse-checkout', 'set', '--no-cone', PACKAGE_PATH])
    git(scratch, ['fetch', '--quiet', '--depth=1', 'origin', ref])
    git(scratch, ['checkout', '--quiet', 'FETCH_HEAD'])
    copyFrom(scratch)
    writeLock(ref, git(scratch, ['rev-parse', 'HEAD']))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const [command, ...rest] = process.argv.slice(2)
if (command === 'check') {
  check()
} else if (command === 'sync') {
  sync(rest)
} else if (command === 'hash') {
  console.log(hashTree(TARGET))
} else {
  console.error(
    'Usage: bun scripts/open-doors.ts check | sync [--from <path>] [--ref <ref>]',
  )
  process.exit(2)
}
