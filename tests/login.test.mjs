import test from 'node:test'
import assert from 'node:assert/strict'
import { loginItem } from '../desktop/login.mjs'

test('开发环境和非 Mac 不注册登录项', () => {
  assert.equal(loginItem({ isPackaged: false }, 'darwin'), null)
  assert.equal(loginItem({ isPackaged: true }, 'linux'), null)
})
test('只在用户切换时注册，跟随系统状态，保留本次启动来源', () => {
  let status = 'not-registered'
  const writes = []
  const app = {
    isPackaged: true,
    getLoginItemSettings: () => ({ status, wasOpenedAtLogin: true }),
    setLoginItemSettings: ({ openAtLogin }) => {
      writes.push(openAtLogin)
      status = openAtLogin ? 'enabled' : 'not-registered'
    },
  }
  const login = loginItem(app, 'darwin')
  assert.equal(login.read().atLogin, true)
  assert.deepEqual(writes, [])
  assert.equal(login.set(true).enabled, true)
  assert.equal(login.set(true).enabled, true)
  assert.equal(login.set(false).enabled, false)
  status = 'enabled'
  assert.equal(login.read().enabled, true)
  assert.deepEqual(writes, [true, false])
})
test('系统要求批准或注册未生效时不显示为已开启', () => {
  let status = 'requires-approval'
  const login = loginItem(
    {
      isPackaged: true,
      getLoginItemSettings: () => ({ status, openAtLogin: true, wasOpenedAtLogin: false }),
      setLoginItemSettings: () => {},
    },
    'darwin',
  )
  assert.equal(login.read().atLogin, false)
  assert.equal(login.set(true).pending, true)
  assert.equal(login.read().enabled, false)
  status = 'not-registered'
  assert.equal(login.set(true).error, true)
})
