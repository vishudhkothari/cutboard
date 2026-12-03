import test from 'node:test'
import assert from 'node:assert/strict'
import { createAccountStorage } from './accountStorage.js'

test('database reset excludes preserved recipes and other owners even when photo cleanup fails', async () => {
  const rows = new Map([
    ['A:setup', { name: 'Profile A' }],
    ['B:setup', { name: 'Profile B' }],
    ['A:recipes', [{ id: 'saved' }]],
  ])
  const client = {
    auth: { async getUser() { return { data: { user: { id: 'A' } } } } },
    from(table) {
      assert.equal(table, 'user_data')
      return { delete() { return { eq(column, owner) {
        assert.equal(column, 'user_id')
        return { async neq(keyColumn, key) {
          assert.equal(keyColumn, 'key')
          for (const id of rows.keys()) if (id.startsWith(owner + ':') && id !== owner + ':' + key) rows.delete(id)
          return { error: null }
        } }
      } } } }
    },
    storage: { from() { return { async list() { return { error: new Error('Photo service unavailable') } } } } },
  }
  const store = createAccountStorage(client, 'A')
  await store.resetRows({ preserveKeys: ['recipes'] })
  await assert.rejects(store.clearPhotos(), /Photo service unavailable/)
  assert.deepEqual([...rows], [
    ['B:setup', { name: 'Profile B' }],
    ['A:recipes', [{ id: 'saved' }]],
  ])
})

test('photo listing and cleanup cover multiple pages in the signed-in folder', async () => {
  const files = Array.from({ length: 205 }, (_, index) => ({ name: '2026-01-01_' + index + '.jpg' }))
  const removed = []
  const client = {
    auth: { async getUser() { return { data: { user: { id: 'A' } } } } },
    storage: { from(bucket) {
      assert.equal(bucket, 'progress-photos')
      return {
        async list(owner, { limit, offset }) {
          assert.equal(owner, 'A')
          return { data: files.slice(offset, offset + limit) }
        },
        async remove(paths) {
          assert(paths.length <= 100)
          removed.push(...paths)
          return { error: null }
        },
      }
    } },
  }
  const store = createAccountStorage(client, 'A')
  const paths = await store.listPhotos()
  assert.equal(paths.length, 205)
  await store.clearPhotos()
  assert.deepEqual(removed, paths)
})
