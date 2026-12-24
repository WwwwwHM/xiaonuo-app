// 语音/录音错误码到用户文案的纯函数映射（对齐 xiaonuo-demo/utils/speech-errors.js）。
// 文案不出现插件、供应商、模型名；error.report=true 表示值得写入诊断遥测，并非展示给用户。
export type SpeechErrorInfo = {
  text: string
  report?: boolean
  silent?: boolean
  code?: string | number
}

const ASR: Record<string, SpeechErrorInfo> = {
  '-30001': { text: '录音没开始，请重试' },
  '-30002': { text: '录音已中断，请重说' },
  '-30003': { text: '没听清，请靠近麦克风重试' },
  '-30004': { text: '网络有点慢，请重试' },
  '-30005': { text: '暂时没能识别，请稍后再试' },
  '-30006': { text: '说得有点久，请简短一点再试' },
  '-30007': { text: '语音暂不可用，请稍后再试', report: true },
  '-30008': { text: '网络有点慢，请重试' },
  '-30009': { text: '语音暂不可用，请稍后再试', report: true },
  '-30010': { text: '语音暂不可用，请稍后再试', report: true },
  '-30011': { text: '', silent: true },
  '-30012': { text: '', silent: true },
  '-30013': { text: '语音暂不可用，请稍后再试' },
  '-40001': { text: '使用的人有点多，请稍后再试', report: true }
}
const TTS: Record<string, SpeechErrorInfo> = {
  '-20001': { text: '暂时没能朗读，请稍后再试' },
  '-20002': { text: '暂时没能朗读，请稍后再试' },
  '-20003': { text: '暂时没能朗读，请稍后再试' },
  '-20005': { text: '暂时没能朗读，请稍后再试' },
  '-40001': { text: '使用的人有点多，请稍后再试', report: true }
}
const LOCAL: Record<string, SpeechErrorInfo> = {
  UNAVAILABLE: { text: '语音暂不可用，请稍后再试', report: true },
  AUTH_DENIED: { text: '没有录音权限，仍可打字提问' },
  EMPTY: { text: '没有听清，请再说一遍' },
  SHORT: { text: '内容有点短，请多说几个字' },
  TRUNCATED: { text: '内容较长，已保留前 2000 字' },
  AUDIO_ERROR: { text: '暂时没能朗读，请稍后再试' }
}
const FALLBACK: SpeechErrorInfo = { text: '语音暂不可用，请稍后再试' }

export function mapSpeechError(code: string | number, kind?: 'asr' | 'tts'): SpeechErrorInfo {
  const table = kind === 'tts' ? TTS : kind === 'asr' ? ASR : LOCAL
  const key = typeof code === 'number' ? String(code) : String(code ?? '')
  const found: SpeechErrorInfo = table[key] !== undefined && table[key] !== null ? table[key] : FALLBACK
  return { text: found.text, report: found.report, silent: found.silent, code }
}
