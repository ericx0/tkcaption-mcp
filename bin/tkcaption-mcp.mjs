#!/usr/bin/env node
/**
 * Zero-dependency MCP stdio <-> Streamable HTTP bridge for tkcaption.com.
 * Reads newline-delimited JSON-RPC 2.0 requests from stdin, forwards them to
 * https://tkcaption.com/api/mcp, and writes responses to stdout.
 */

import readline from 'node:readline'

const ENDPOINT = (process.env.TKCAPTION_MCP_URL || 'https://tkcaption.com/api/mcp').trim()
const API_KEY = (process.env.TKCAPTION_MCP_API_KEY || '').trim()
const REQUEST_TIMEOUT_MS = 30_000

function writeStdout(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`)
}

function buildErrorResponse(id, code, message) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message },
  }
}

async function forwardLine(line) {
  const trimmed = line.trim()
  if (!trimmed) return

  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    writeStdout(buildErrorResponse(null, -32700, 'Parse error: invalid JSON'))
    return
  }

  const reqId =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'id' in parsed
      ? parsed.id
      : null

  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  }
  if (API_KEY) {
    headers['Authorization'] = `Bearer ${API_KEY}`
  }

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(parsed),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    if (res.status === 202) {
      return
    }

    const text = await res.text()
    if (!text.trim()) {
      if (reqId !== null && reqId !== undefined) {
        writeStdout(
          buildErrorResponse(reqId, -32603, `Empty response from ${ENDPOINT} (HTTP ${res.status})`),
        )
      }
      return
    }

    try {
      const json = JSON.parse(text)
      writeStdout(json)
    } catch {
      if (reqId !== null && reqId !== undefined) {
        writeStdout(
          buildErrorResponse(reqId, -32603, `Unexpected non-JSON response (HTTP ${res.status})`),
        )
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error'
    process.stderr.write(`[tkcaption-mcp] Bridge error: ${msg}\n`)
    if (reqId !== null && reqId !== undefined) {
      writeStdout(buildErrorResponse(reqId, -32603, `Bridge request failed: ${msg}`))
    }
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
})

let queue = Promise.resolve()
rl.on('line', (line) => {
  queue = queue.then(() => forwardLine(line))
})

rl.on('close', async () => {
  await queue
  process.exit(0)
})
