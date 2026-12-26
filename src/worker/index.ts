// One Worker serves all of tapes.audetic.link: the app (static assets, with
// the single-page fallback), the Locker relay at /l/*, and the native app
// link files under /.well-known/.

import packageJson from '../../package.json' with { type: 'json' }
import { type WorkerEnv } from './env'
import { handleRelay, isRelayPath } from './relay'
import { isWellKnownPath, wellKnownResponse } from './wellKnown'

export const softwareVersion: string = packageJson.version

const logFailure = (request: Request, error: unknown): Response => {
  // NOTE: Logged without the path: relay paths carry locker ids.
  console.error('Locker relay failed', request.method, error)
  return new Response(JSON.stringify({ error: 'The relay hit a snag.' }), {
    status: 500,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
    },
  })
}

export const route = (
  request: Request,
  env: WorkerEnv,
  now: () => number = Date.now,
): Promise<Response> => {
  const url = new URL(request.url)
  if (isRelayPath(url.pathname)) {
    return handleRelay(
      { db: env.DB, version: softwareVersion, now },
      request,
    ).catch(error => logFailure(request, error))
  }
  if (isWellKnownPath(url.pathname)) {
    return Promise.resolve(wellKnownResponse(url.pathname, env))
  }
  return env.ASSETS.fetch(request)
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return route(request, env)
  },
}
