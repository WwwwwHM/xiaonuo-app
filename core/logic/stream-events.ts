// NDJSON 行缓冲：把流式响应（字符串或字节块）切成完整 JSON 行逐条回调。
// 后端 NDJSON 把非 ASCII 转义成 \uXXXX，因此字节块拼接不需要 TextDecoder 也能拼出正确行；
// 单次响应上限 16MB，超出直接报错，避免异常响应撑爆内存。
export const MAX_STREAM_CHARS = 16000000

export function createNdjsonReader(onEvent: (event: any) => void) {
  let buffer = ''
  return (data: string | ArrayBuffer | Uint8Array) => {
    if (typeof data === 'string') buffer += data
    else {
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
      for (let index = 0; index < bytes.length; index += 8192) {
        buffer += String.fromCharCode.apply(null, Array.from(bytes.subarray(index, index + 8192)))
      }
    }
    if (buffer.length > MAX_STREAM_CHARS) throw new Error('服务响应过大，请重试')
    let end = 0
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end)
      buffer = buffer.slice(end + 1)
      if (line.trim()) onEvent(JSON.parse(line))
    }
  }
}

// 兼容旧名：streamEvents(onEvent) 返回逐块消费函数。
export function streamEvents(onEvent: (event: any) => void) {
  return createNdjsonReader(onEvent)
}
