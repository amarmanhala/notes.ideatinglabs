import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://notes.test' })
for (const key of ['window', 'document', 'navigator']) Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const NativeMessageChannel = globalThis.MessageChannel, channels = []
globalThis.MessageChannel = class extends NativeMessageChannel { constructor() { super(); channels.push(this) } }
after(() => { dom.window.close(); channels.forEach(channel => { channel.port1.close(); channel.port2.close() }); globalThis.MessageChannel = NativeMessageChannel })

const built = await build({
  stdin: {
    contents: "export { createElement, act } from 'react'; export { createRoot } from 'react-dom/client'; export { AuthProvider } from './src/AuthProvider'; export { useAuth } from './src/authContext';",
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'browser', format: 'esm', jsx: 'automatic', write: false,
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env.VITE_AUTH_ENABLED': '"true"' },
})
const { createElement, act, createRoot, AuthProvider, useAuth } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`)

test('a late session response cannot restore a previous account after sign-out', async t => {
  let finish
  let state
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.credentials, 'same-origin')
    if (url === '/api/auth/sign-out') return Response.json({ ok: true })
    assert.equal(url, '/api/account')
    return new Promise(resolve => { finish = resolve })
  })
  function View() { state = useAuth(); return createElement('span', null, state.session?.user.id ?? 'guest') }
  const container = document.getElementById('root')
  const root = createRoot(container)
  try {
    await act(async () => root.render(createElement(AuthProvider, null, createElement(View))))
    await act(async () => state.signOut())
    await act(async () => finish(Response.json({ account: { id: 'old', email: 'old@example.test', profile: {} } })))
    assert.equal(container.textContent, 'guest')
  } finally { await act(async () => root.unmount()) }
})
