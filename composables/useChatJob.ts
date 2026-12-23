// 对话任务单例：页面只负责订阅当前成员的 job；离开页面（切 tab）不取消生成，回来继续显示。
import { api } from '../core/api/client'
import { createChatJobManager } from '../core/logic/chat-jobs'
import type { ChatJob } from '../core/logic/chat-jobs'

export const chatJobs = createChatJobManager((payload, handlers) => api.chat(payload, handlers))

export function startChat(memberId: string, question: string, context: any, conversationId?: string, contextRevision?: number): ChatJob {
  return chatJobs.start({ memberId, question, context, conversationId, contextRevision, userMessage: { role: 'user', text: question } })
}
