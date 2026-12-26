interface AssetsBinding {
  readonly fetch: (request: Request) => Promise<Response>
}

export interface WorkerEnv {
  readonly ASSETS: AssetsBinding
  readonly DB: D1Database
  // Native app links. Optional: unset serves the files with no app listed.
  readonly APPLE_TEAM_ID?: string
  readonly ANDROID_SHA256_FINGERPRINTS?: string
}
