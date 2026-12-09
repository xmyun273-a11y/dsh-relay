/**
 * dsh-relay — deliver messages from any local process into a DeepSeek Harness session.
 *
 * Drop a JSON file into the queue directory:
 *   { "id": "build-42", "text": "the build finished, please review" }
 * and the target session starts a new turn within a second.
 *
 * Design notes:
 *  - never throws into the host: every failure is logged, boot is never blocked
 *  - idempotent: a delivered id is never sent twice; files are renamed .done / .error
 *  - logs live outside the watched directory, so writing a log cannot re-trigger the watcher
 *  - delivery uses the same entry point the Web UI uses when you press Enter
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const name = 'dsh-relay'

export function apply(ctx, config = {}) {
  const queueDir = path.resolve(
    config.queueDir || path.join(os.homedir(), '.dsh-relay', 'queue'),
  )
  const targetTitle = config.targetTitle ? String(config.targetTitle) : ''
  const targetSessionId = config.targetSessionId ? String(config.targetSessionId) : ''
  const prefix = String(config.prefix ?? '[relay]')
  const logDir = path.join(path.dirname(queueDir), 'logs')
  const logFile = path.join(logDir, 'relay.log')

  function log(level, message) {
    try {
      const fn = ctx.logger && ctx.logger[level]
      if (typeof fn === 'function') fn.call(ctx.logger, `dsh-relay: ${message}`)
    } catch {}
    try {
      fs.appendFileSync(logFile, `${new Date().toISOString()} [${level}] ${message}\n`, 'utf8')
    } catch {}
  }

  if (!targetTitle && !targetSessionId) {
    log('warn', 'no targetTitle or targetSessionId configured; nothing will be delivered. '
      + 'Set one in the profile cordis.patch.yml under this plugin\'s config.')
    return
  }

  try {
    fs.mkdirSync(queueDir, { recursive: true })
    fs.mkdirSync(logDir, { recursive: true })
  } catch (error) {
    try { console.warn('dsh-relay: cannot create directories:', error && error.message) } catch {}
    return
  }

  const delivered = new Set()
  let timer = null
  let closed = false
  let listedOnce = false

  const controller = () => {
    try { return ctx.get ? ctx.get('sessionController') : undefined } catch { return undefined }
  }

  const titleOf = (item) => {
    const value = item && item.projections && item.projections.values
    return String((value && value.title) || (item && (item.title ?? item.name)) || '')
  }

  async function resolveSession(sc, job) {
    if (job && job.sessionId) return String(job.sessionId)
    if (targetSessionId) return targetSessionId
    const signal = new AbortController().signal
    const result = await sc.list({}, signal)
    const items = (result && result.items) || []
    const hit = items.find((item) => titleOf(item).includes(targetTitle))
    if (hit) return String(hit.sessionId || hit.id || '')
    if (!listedOnce) {
      listedOnce = true
      const names = items.slice(0, 20)
        .map((item) => `${titleOf(item) || '(untitled)'} -> ${item.sessionId}`)
        .join('\n  ')
      log('warn', `no session title contains "${targetTitle}". Sessions:\n  ${names}`)
    }
    return ''
  }

  async function consume(file) {
    const full = path.join(queueDir, file)
    let job
    try {
      job = JSON.parse(fs.readFileSync(full, 'utf8'))
    } catch (error) {
      log('warn', `cannot parse ${file}: ${error && error.message}`)
      try { fs.renameSync(full, `${full}.error`) } catch {}
      return
    }

    const id = String(job.id || file)
    if (delivered.has(id)) {
      try { fs.renameSync(full, `${full}.done`) } catch {}
      return
    }

    const sc = controller()
    if (!sc || typeof sc.prompt !== 'function') {
      log('warn', 'sessionController.prompt is unavailable')
      return
    }

    let sessionId = ''
    try {
      sessionId = await resolveSession(sc, job)
    } catch (error) {
      log('warn', `cannot resolve the target session: ${error && error.message}`)
    }
    if (!sessionId) {
      try { fs.renameSync(full, `${full}.error`) } catch {}
      return
    }

    const text = `${prefix} ${String(job.text || `task ${id}`)}`
    try {
      await sc.prompt({
        sessionId,
        requestId: randomUUID(),
        content: [{ type: 'text', text }],
      }, new AbortController().signal)
      delivered.add(id)
      try { fs.renameSync(full, `${full}.done`) } catch {}
      log('info', `delivered ${id} -> ${sessionId}`)
    } catch (error) {
      log('warn', `delivery of ${id} failed: ${error && error.message}`)
      try { fs.renameSync(full, `${full}.error`) } catch {}
    }
  }

  let draining = false
  async function drain() {
    if (closed || draining) return
    draining = true
    try {
      let files = []
      try { files = fs.readdirSync(queueDir).filter((name) => name.endsWith('.json')) } catch {}
      for (const file of files) {
        if (closed) break
        try { await consume(file) } catch (error) {
          log('warn', `error while handling ${file}: ${error && error.message}`)
        }
      }
    } finally {
      draining = false
    }
  }

  try {
    const watcher = fs.watch(queueDir, (_event, filename) => {
      if (closed) return
      const name = filename ? String(filename) : ''
      if (name && !name.endsWith('.json')) return
      clearTimeout(timer)
      timer = setTimeout(() => { void drain() }, 400)
    })
    setTimeout(() => { void drain() }, 1200)
    log('info', `watching ${queueDir} for ${targetSessionId || `title containing "${targetTitle}"`}`)
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => {
        closed = true
        clearTimeout(timer)
        try { watcher.close() } catch {}
      }, 'dsh-relay.watcher')
    }
  } catch (error) {
    log('warn', `cannot watch ${queueDir}: ${error && error.message}`)
  }
}
