import { createCloudData } from './cloudData.js'

const PHOTO_BUCKET = 'progress-photos'
const PHOTO_PAGE_SIZE = 100

export function createAccountStorage(client, userId) {
  const cloud = createCloudData(client, userId)
  const photos = () => client.storage.from(PHOTO_BUCKET)

  async function requireAccount() {
    const { data, error } = await client.auth.getUser()
    if (error) throw error
    if (data?.user?.id !== userId) throw new Error('The signed-in account changed.')
  }

  async function listPhotoPaths() {
    const paths = []
    for (let offset = 0; ; offset += PHOTO_PAGE_SIZE) {
      const { data, error } = await photos().list(userId, {
        limit: PHOTO_PAGE_SIZE, offset, sortBy: { column: 'name', order: 'asc' },
      })
      if (error) throw error
      const files = data ?? []
      paths.push(...files.filter(file => file.name && file.name !== '.emptyFolderPlaceholder')
        .map(file => `${userId}/${file.name}`))
      if (files.length < PHOTO_PAGE_SIZE) return paths
    }
  }

  return {
    ...cloud,

    async resetRows({ preserveKeys = [] } = {}) {
      await requireAccount()
      await cloud.drain()
      // A single statement leaves preserved rows and their revisions in place.
      let query = client.from('user_data').delete().eq('user_id', userId)
      for (const key of preserveKeys) query = query.neq('key', key)
      const { error } = await query
      if (error) throw error
      cloud.refreshLegacy()
    },

    async clearPhotos() {
      await requireAccount()
      const paths = await listPhotoPaths()
      for (let start = 0; start < paths.length; start += PHOTO_PAGE_SIZE) {
        const { error } = await photos().remove(paths.slice(start, start + PHOTO_PAGE_SIZE))
        if (error) throw error
      }
    },

    async getSharedFoods() {
      const foods = []
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await client.from('shared_foods')
          .select('id,food,created_by').order('id').range(offset, offset + 999)
        if (error) throw error
        const rows = data ?? []
        foods.push(...rows.filter(({ id, food }) => id && typeof food?.name === 'string')
          .map(({ id, food, created_by }) => ({ ...food, id, canEdit: created_by === userId })))
        if (rows.length < 1000) return foods
      }
    },

    async addSharedFood({ canEdit: _canEdit, ...food }) {
      await requireAccount()
      const { error } = await client.from('shared_foods')
        .upsert({ id: food.id, food, created_by: userId }, { onConflict: 'id' })
      if (error) throw error
    },

    async uploadPhoto(blob, date) {
      await requireAccount()
      const path = `${userId}/${date}_${crypto.randomUUID()}.jpg`
      const { error } = await photos().upload(path, blob, { contentType: blob.type || 'image/jpeg' })
      if (error) throw error
      return path
    },

    async listPhotos() {
      await requireAccount()
      return listPhotoPaths()
    },

    async photoUrl(path) {
      if (!path.startsWith(`${userId}/`)) throw new Error('This photo belongs to a different account.')
      const { data, error } = await photos().createSignedUrl(path, 3600)
      if (error) throw error
      return data.signedUrl
    },

    async deletePhoto(path) {
      await requireAccount()
      if (!path.startsWith(`${userId}/`)) throw new Error('This photo belongs to a different account.')
      const { error } = await photos().remove([path])
      if (error) throw error
      return true
    },
  }
}
