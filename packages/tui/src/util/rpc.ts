/** The message of an RPC failure (a plain `{type, message, data}` object) or any thrown value. */
export function rpcMessage(error: unknown) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string")
    return error.message
  return error instanceof Error ? error.message : String(error)
}
