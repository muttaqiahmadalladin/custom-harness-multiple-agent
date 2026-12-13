// HTTP helpers for the wire adapters.

export class HttpError extends Error {
  constructor(status, body, url) {
    let msg = body
    try {
      const j = JSON.parse(body)
      msg = j.error?.message ?? j.error ?? j.message ?? body
      if (typeof msg !== "string") msg = JSON.stringify(msg)
    } catch {}
    super(`HTTP ${status}: ${String(msg).slice(0, 400)}`)
    this.status = status
    this.url = url
    // 4xx (except 408/429) won't fix themselves by retrying
    this.fatal = status >= 400 && status < 500 && status !== 408 && status !== 429
  }
}

/** Yield the data payload of each server-sent event. */
export async function* readSSE(body) {
  const dec = new TextDecoder()
  let buf = ""
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true })
    let i
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const block = buf.slice(0, i)
      buf = buf.slice(i).replace(/^\r?\n\r?\n/, "")
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n")
      if (data) yield data
    }
  }
  const rest = buf.trim()
  if (rest.startsWith("data:")) yield rest.slice(5).trimStart()
}

/** Yield each JSON line of an NDJSON stream. */
export async function* readNDJSON(body) {
  const dec = new TextDecoder()
  let buf = ""
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true })
    let i
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (line) yield JSON.parse(line)
    }
  }
  if (buf.trim()) yield JSON.parse(buf)
}
