import test from 'node:test'
import assert from 'node:assert/strict'
import { checkAction } from './guard.mjs'

test('普通点击放行', () => {
  const result = checkAction({ action: 'click', target: 'e3' }, { text: '同意并继续' }, { goal: '同意隐私协议并进入' })
  assert.equal(result.decision, 'allow')
})

test('目标未要求时拦截高风险操作：注销账号', () => {
  const result = checkAction({ action: 'click', target: 'e9' }, { text: '注销账号' }, { goal: '进入问小诺发一条消息', criteria: '出现回答' })
  assert.equal(result.decision, 'deny')
  assert.equal(result.rule, 'account-delete')
  assert.match(result.reason, /高风险操作/)
})

test('测试目标明确提到注销时放行', () => {
  const result = checkAction({ action: 'click', target: 'e9' }, { text: '注销账号' }, { goal: '验证注销账号需要输入完整确认文字' })
  assert.equal(result.decision, 'allow')
  assert.equal(result.rule, 'account-delete-requested')
})

test('清空/删除/取消提醒 未要求时拦截', () => {
  assert.equal(checkAction({ action: 'click', target: 'e1' }, { text: '清空对话' }, { goal: '发消息并等待回答' }).decision, 'deny')
  assert.equal(checkAction({ action: 'click', target: 'e2' }, { text: '删除这段对话' }, { goal: '重命名历史对话' }).decision, 'deny')
  assert.equal(checkAction({ action: 'click', target: 'e4' }, { text: '确认取消' }, { goal: '创建定时提醒' }).decision, 'deny')
})

test('验收要点里提到也算明确要求', () => {
  const result = checkAction({ action: 'click', target: 'e4' }, { text: '确认取消' }, { goal: '取消这条提醒', criteria: '状态变为已取消' })
  assert.equal(result.decision, 'allow')
})

test('敏感输入框一律拒绝', () => {
  assert.equal(checkAction({ action: 'type', target: 'e1', text: '123456' }, { inputType: 'password', placeholder: '登录密码' }, { goal: '登录' }).decision, 'deny')
  assert.equal(checkAction({ action: 'type', target: 'e1', text: '888888' }, { inputType: 'text', placeholder: '短信验证码' }, { goal: '登录' }).decision, 'deny')
  assert.equal(checkAction({ action: 'type', target: 'e1', text: 'x' }, { sensitive: true }, { goal: '登录' }).decision, 'deny')
})

test('relaunch 仅允许 /pages 路由', () => {
  assert.equal(checkAction({ action: 'relaunch', url: '/pages/visits/visits' }, null, {}).decision, 'allow')
  assert.equal(checkAction({ action: 'relaunch', url: 'https://evil.example/x' }, null, {}).decision, 'deny')
  assert.equal(checkAction({ action: 'relaunch', url: '/pages/../admin' }, null, {}).decision, 'deny')
})

test('未知动作拒绝，finish/wait/back/assert 放行', () => {
  assert.equal(checkAction({ action: 'shell', cmd: 'rm -rf' }, null, {}).decision, 'deny')
  assert.equal(checkAction({ action: 'finish', verdict: 'pass' }, null, {}).decision, 'allow')
  assert.equal(checkAction({ action: 'wait', ms: 100 }, null, {}).decision, 'allow')
  assert.equal(checkAction({ action: 'back' }, null, {}).decision, 'allow')
})
