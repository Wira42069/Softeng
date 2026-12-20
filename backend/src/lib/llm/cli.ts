// Local CLI providers: the person's own installed `claude` or `agy` (Antigravity), run single-turn
// with tools off and their own sign-in. The prompt goes over stdin and no shell is involved.
//
// These spawn binaries on the machine the server runs on, so they are only offered where that is
// the person's own machine: when ENABLE_LOCAL_CLI_AI=true, or whenever NODE_ENV is not production.

import { spawn, type ChildProcess } from 'node:child_process'
import { access, constants, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ProviderError, type LlmCall, type LlmReply } from './types.js'

export type CliProvider = 'claude-cli' | 'agy-cli'

export const CLI_META: Record<CliProvider, { bin: string; label: string }> = {
  'claude-cli': { bin: 'claude', label: 'Claude CLI' },
  'agy-cli': { bin: 'agy', label: 'Antigravity CLI' },
}

export function localCliEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ENABLE_LOCAL_CLI_AI === 'true') return true
  if (env.ENABLE_LOCAL_CLI_AI === 'false') return false
  return env.NODE_ENV !== 'production'
}

export interface CliCommandRequest {
  command: string
  args: string[]
  stdin: string
  timeoutMs?: number
}

export interface CliCommandResult {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  authPrompted: boolean
}

export type CliRunner = (req: CliCommandRequest, signal: AbortSignal) => Promise<CliCommandResult>

export class CliMissingError extends Error {}

const MAX_BUFFER_BYTES = 2 * 1024 * 1024
const STRIPPED_ENV_KEYS = new Set(['GEMINI_HOME', 'ANTIGRAVITY_APP_DATA_DIR', 'AGY_ACP_FORCE_FILE_STORAGE'])
const INTERACTIVE_AUTH_PROMPT =
  /authentication required[\s\S]*(?:visit the url|open this url|waiting for authentication|paste the authorization code)|waiting for authentication \(timeout/i

/** Copies the environment without harness overrides, so the CLI uses the person's normal credential store. */
function cliEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || STRIPPED_ENV_KEYS.has(key.toUpperCase())) continue
    out[key] = value
  }
  return out
}

function envValue(env: NodeJS.ProcessEnv, name: string): string {
  if (env[name] !== undefined) return env[name] ?? ''
  if (process.platform === 'win32') {
    const upper = name.toUpperCase()
    for (const [k, v] of Object.entries(env)) if (k.toUpperCase() === upper && v !== undefined) return v
  }
  return ''
}

async function isExecutableFile(filePath: string): Promise<boolean> {
  try {
    if (!(await stat(filePath)).isFile()) return false
    if (process.platform !== 'win32') await access(filePath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Resolves a bare command name on PATH without a shell. Prefers .exe and .com on Windows. */
export async function findOnPath(command: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const name = command.trim()
  // Only bare names are accepted: a CLI is never given as a path.
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return null
  const dirs = envValue(env, 'PATH')
    .split(path.delimiter)
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean)
  const names =
    process.platform === 'win32'
      ? [...(envValue(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').map((e) => `${name}${e.toLowerCase()}`), name]
      : [name]
  for (const dir of dirs) {
    for (const candidate of names) {
      const full = path.join(dir, candidate)
      if (await isExecutableFile(full)) return full
    }
  }
  return null
}

export async function detectClis(env: NodeJS.ProcessEnv = process.env): Promise<{ claude: boolean; agy: boolean }> {
  const [claude, agy] = await Promise.all([findOnPath('claude', env), findOnPath('agy', env)])
  return { claude: Boolean(claude), agy: Boolean(agy) }
}

function terminate(child: ChildProcess): void {
  try {
    child.kill()
  } catch {
    return
  }
  if (process.platform === 'win32') return
  setTimeout(() => {
    try {
      child.kill('SIGKILL')
    } catch {
      // already exited
    }
  }, 1500).unref()
}

/** Runs a CLI without a shell, passing the prompt over stdin, and stops it on abort, timeout or an interactive sign-in prompt. */
export const runCliCommand: CliRunner = async (req, signal) => {
  signal.throwIfAborted()
  const env = cliEnv()
  const bin = await findOnPath(req.command, env)
  if (!bin) throw new CliMissingError(`Could not find "${req.command}" on your PATH`)
  const timeoutMs = req.timeoutMs ?? 90_000

  return new Promise<CliCommandResult>((resolve, reject) => {
    let settled = false
    let timedOut = false
    let authPrompted = false
    let stdout = ''
    let stderr = ''
    let bytes = 0
    const child = spawn(bin, req.args, { cwd: os.tmpdir(), env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })

    const onAbort = () => terminate(child)
    const timer = setTimeout(() => {
      timedOut = true
      terminate(child)
    }, timeoutMs)
    const cleanup = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
    }
    signal.addEventListener('abort', onAbort, { once: true })

    const append = (chunk: Buffer, target: 'stdout' | 'stderr') => {
      if (bytes >= MAX_BUFFER_BYTES) return
      const slice = bytes + chunk.length > MAX_BUFFER_BYTES ? chunk.subarray(0, MAX_BUFFER_BYTES - bytes) : chunk
      bytes += slice.length
      if (target === 'stdout') stdout += slice.toString('utf8')
      else stderr += slice.toString('utf8')
      if (!authPrompted && INTERACTIVE_AUTH_PROMPT.test(`${stderr}\n${stdout}`)) {
        authPrompted = true
        terminate(child)
      }
    }
    child.stdout.on('data', (c: Buffer) => append(c, 'stdout'))
    child.stderr.on('data', (c: Buffer) => append(c, 'stderr'))

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err.code === 'ENOENT' ? new CliMissingError(`Could not find "${req.command}" on your PATH`) : err)
    })
    child.on('close', (exitCode) => {
      if (settled) return
      settled = true
      cleanup()
      if (signal.aborted) reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'))
      else resolve({ exitCode, stdout, stderr, timedOut, authPrompted })
    })
    // Swallow EPIPE if the child exits before it reads stdin.
    child.stdin.on('error', () => undefined)
    child.stdin.end(req.stdin, 'utf8')
  })
}

/* --------------------------------------------------------------- answers */

const AUTH_ERROR_RE = /authentication required|not authenticated|please sign in|login required|claude auth login|invalid api key|unauthorized|not logged in|sign in to|oauth/i
const MODEL_ERROR_RE = /invalid model|unknown model|not recognized as a known model|model .* not found|no such model/i

/** Drops a model's visible reasoning tags and caps the answer. */
export function cleanAnswer(raw: unknown, max = 200_000): string {
  return typeof raw === 'string' ? raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim().slice(0, max) : ''
}

export function classifyCliError(provider: CliProvider, model: string | undefined, detail: string): ProviderError {
  const { bin, label } = CLI_META[provider]
  if (AUTH_ERROR_RE.test(detail)) return new ProviderError(`${label} is not signed in. Run "${bin}" in a terminal and sign in first.`, null, 502)
  if (MODEL_ERROR_RE.test(detail)) {
    return new ProviderError(model ? `${label} did not recognise the model “${model}”. Leave the model blank to use its default.` : `${label} could not load its default model.`)
  }
  const line = detail.split(/\r?\n/).map((l) => l.trim()).find(Boolean)
  return new ProviderError(line ? `${label} failed: ${line.replace(/\s+/g, ' ').slice(0, 240)}` : `${label} stopped before answering. Try again.`)
}

interface ClaudeJsonOutput {
  result?: unknown
  is_error?: boolean
  modelUsage?: Record<string, unknown>
}

export function parseClaudeJson(stdout: string): ClaudeJsonOutput | null {
  const trimmed = stdout.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed) as ClaudeJsonOutput
  } catch {
    // Some builds print a warning line before the JSON envelope.
    for (const line of trimmed.split(/\r?\n/).reverse()) {
      if (!line.trim().startsWith('{')) continue
      try {
        return JSON.parse(line) as ClaudeJsonOutput
      } catch {
        continue
      }
    }
    return null
  }
}

interface AgyResult {
  status?: string
  response?: unknown
  error?: unknown
}

interface AgyEvent {
  event?: string
  init?: { model?: unknown }
  step_update?: { step_type?: string; text_delta?: unknown }
  result?: AgyResult
  status?: string
  response?: unknown
  error?: unknown
}

export function parseAgyOutput(stdout: string): { result: AgyResult | null; streamedText: string; initModel?: string } {
  let result: AgyResult | null = null
  let streamedText = ''
  let initModel: string | undefined
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line.startsWith('{')) continue
    let parsed: AgyEvent
    try {
      parsed = JSON.parse(line) as AgyEvent
    } catch {
      continue
    }
    if (parsed.event === 'init' && typeof parsed.init?.model === 'string' && parsed.init.model.trim()) initModel = parsed.init.model.trim()
    else if (parsed.event === 'step_update' && parsed.step_update?.step_type === 'agent_response' && typeof parsed.step_update.text_delta === 'string') streamedText += parsed.step_update.text_delta
    else if (parsed.event === 'result' && parsed.result && typeof parsed.result === 'object') result = parsed.result
    else if (!parsed.event && (typeof parsed.status === 'string' || typeof parsed.response === 'string')) result = { status: parsed.status, response: parsed.response, error: parsed.error }
  }
  return { result, streamedText, initModel }
}

const seconds = (ms: number) => Math.max(1, Math.round(ms / 1000))

async function run(provider: CliProvider, args: string[], stdin: string, timeoutMs: number, runner: CliRunner, signal: AbortSignal): Promise<CliCommandResult> {
  const { bin, label } = CLI_META[provider]
  try {
    return await runner({ command: bin, args, stdin, timeoutMs }, signal)
  } catch (err) {
    signal.throwIfAborted()
    if (err instanceof CliMissingError) throw new ProviderError(`Could not find "${bin}" on your PATH. Install ${label} or choose another option.`, null, 502)
    throw new ProviderError(`Could not start ${label}: ${(err as Error).message}`)
  }
}

async function claudeCli(model: string, call: LlmCall, runner: CliRunner, timeoutMs: number, signal: AbortSignal): Promise<LlmReply> {
  const args = [
    '-p',
    '--safe-mode',
    '--tools',
    '',
    '--no-session-persistence',
    '--disable-slash-commands',
    '--strict-mcp-config',
    '--permission-prompts',
    'none',
    '--output-format',
    'json',
    '--system-prompt',
    call.system,
    ...(model ? ['--model', model] : []),
  ]
  const res = await run('claude-cli', args, call.prompt, timeoutMs, runner, signal)
  if (res.authPrompted) throw new ProviderError('Claude CLI is not signed in. Run "claude" in a terminal and sign in first.')
  if (res.timedOut) throw new ProviderError(`Claude CLI took longer than ${seconds(timeoutMs)} seconds to answer.`)
  const parsed = parseClaudeJson(res.stdout)
  if (parsed?.is_error || res.exitCode !== 0) {
    const detail = (typeof parsed?.result === 'string' && parsed.result) || res.stderr || res.stdout
    throw classifyCliError('claude-cli', model, detail)
  }
  if (!parsed && res.stdout.trim().startsWith('{')) throw new ProviderError('Claude CLI returned an unreadable answer. Try again.')
  const text = cleanAnswer(parsed ? parsed.result : res.stdout)
  if (!text) throw new ProviderError('Claude CLI sent back an empty answer. Try again.')
  const detected = parsed?.modelUsage ? Object.keys(parsed.modelUsage)[0] : undefined
  return { text, model: model || detected || 'default' }
}

async function agyCli(model: string, call: LlmCall, runner: CliRunner, timeoutMs: number, signal: AbortSignal): Promise<LlmReply> {
  const sessionSettings = JSON.stringify({ toolPermission: 'strict', allowNonWorkspaceAccess: false, notifications: false, showFeedbackSurvey: false, showTips: false })
  const args = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--disable-slash-commands',
    '--mode',
    'plan',
    '--print-timeout',
    `${seconds(timeoutMs)}s`,
    '--settings',
    sessionSettings,
    ...(model ? ['--model', model] : []),
  ]
  const stdin = `${JSON.stringify({ event: 'user', message: { content: `${call.system}\n\n${call.prompt}` } })}\n`
  const res = await run('agy-cli', args, stdin, timeoutMs, runner, signal)
  if (res.authPrompted) throw new ProviderError('Antigravity CLI is not signed in. Run "agy" in a terminal and sign in first.')
  if (res.timedOut) throw new ProviderError(`Antigravity CLI took longer than ${seconds(timeoutMs)} seconds to answer.`)
  const { result, streamedText, initModel } = parseAgyOutput(res.stdout)
  if ((result?.status && result.status !== 'SUCCESS') || res.exitCode !== 0) {
    const detail = (typeof result?.error === 'string' && result.error) || res.stderr || res.stdout || result?.status || ''
    throw classifyCliError('agy-cli', model, detail)
  }
  const text = cleanAnswer(typeof result?.response === 'string' && result.response.trim() ? result.response : streamedText)
  if (!text) throw new ProviderError('Antigravity CLI sent back an empty answer. Try again.')
  return { text, model: model || initModel || 'default' }
}

export async function cliGenerate(provider: CliProvider, model: string, call: LlmCall, runner: CliRunner = runCliCommand, timeoutMs = 120_000): Promise<LlmReply> {
  const signal = call.signal ?? new AbortController().signal
  return provider === 'claude-cli' ? claudeCli(model, call, runner, timeoutMs, signal) : agyCli(model, call, runner, timeoutMs, signal)
}
