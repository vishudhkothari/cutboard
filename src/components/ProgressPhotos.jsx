import { useCallback, useEffect, useRef, useState } from 'react'
import { C, F, card, btn, LBL, useIsMobile } from '../lib/theme'
import { Icon } from '../lib/icons'
import { useAccountStore } from '../lib/AccountStore'
import { fmtDate } from '../lib/calendar'
import { validDate } from '../lib/modelInputs'

const PAGE_SIZE = 24
const PREVIEW_TTL = 55 * 60 * 1000

async function resizeImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('Select an image file.')
  const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(file).catch(() => null) : null
  const sourceUrl = bitmap ? null : URL.createObjectURL(file)
  try {
    const image = bitmap ?? await new Promise((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error('This image could not be opened.'))
      element.src = sourceUrl
    })
    const width = image.naturalWidth || image.width
    const height = image.naturalHeight || image.height
    const scale = Math.min(1, 1280 / Math.max(width, height))
    if (scale === 1 && file.type === 'image/jpeg') return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Could not prepare the image.')), 'image/jpeg', 0.82,
    ))
  } finally {
    bitmap?.close()
    if (sourceUrl) URL.revokeObjectURL(sourceUrl)
  }
}

function PhotoPreview({ photo, sign, onOpen, comparison }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    sign(photo.path, attempt > 0).then(value => {
      if (active) { setUrl(value); setFailed(false) }
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [sign, photo.path, attempt])

  const retryPreview = () => { setFailed(false); setUrl(''); retry(value => value + 1) }
  const date = fmtDate(photo.date)
  return <div style={{ minWidth: 0 }}>
    {failed ? <button type="button" style={btn(false, true)} onClick={retryPreview}>Retry preview for {date}</button>
      : !url ? <div role="status" style={{ color: C.textSub, aspectRatio: '3/4' }}>Loading preview</div>
      : <button type="button" aria-label={'View progress photo for ' + date} onClick={() => onOpen(photo, url)}
        style={{ width: '100%', border: 0, padding: 0, background: 'none', cursor: 'pointer' }}>
        <img src={url} alt="" loading="lazy" onError={() => setFailed(true)}
          style={{ width: '100%', aspectRatio: '3/4', objectFit: 'cover', borderRadius: comparison ? 12 : 10 }} />
      </button>}
    <span style={{ fontSize: 11, color: C.textSub }}>{date}</span>
  </div>
}

export default function ProgressPhotos({ asOfDate }) {
  const store = useAccountStore()
  const mobile = useIsMobile()
  const [photos, setPhotos] = useState(null)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [viewer, setViewer] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef(null)
  const signatures = useRef(new Map())

  const sign = useCallback((path, force = false) => {
    const current = signatures.current.get(path)
    if (current && current.expires > Date.now() && !force) return current.request
    const request = store.photoUrl(path).catch(error => {
      if (signatures.current.get(path)?.request === request) signatures.current.delete(path)
      throw error
    })
    signatures.current.set(path, { request, expires: Date.now() + PREVIEW_TTL })
    return request
  }, [store])

  const load = useCallback(async () => {
    setError('')
    try {
      const paths = await store.listPhotos()
      setPhotos(paths.map(path => ({ path, date: path.split('/')[1]?.slice(0, 10) }))
        .filter(photo => validDate(photo.date)))
    } catch (error) { setError(error.message || 'Progress photos could not be loaded.') }
  }, [store])
  useEffect(() => { load() }, [load])

  async function add(file) {
    if (!file || busy) return
    setBusy(true)
    setError('')
    try {
      const path = await store.uploadPhoto(await resizeImage(file), asOfDate)
      setPhotos(previous => [...(previous ?? []), { path, date: asOfDate }].sort((a, b) => a.path.localeCompare(b.path)))
    } catch (error) { setError(error.message || 'Unable to upload the photo.') }
    finally { setBusy(false) }
  }

  async function remove(photo) {
    if (busy || !confirm('Delete this photo?')) return
    setBusy(true)
    try {
      await store.deletePhoto(photo.path)
      signatures.current.delete(photo.path)
      setPhotos(previous => previous.filter(item => item.path !== photo.path))
      setViewer(null)
    } catch (error) { setError(error.message || 'Unable to delete the photo.') }
    finally { setBusy(false) }
  }

  const first = photos?.[0]
  const latest = photos?.length > 1 ? photos.at(-1) : null
  const open = (photo, url) => setViewer({ ...photo, url })
  return <section style={card()}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
      <h2 style={{ display: 'inline-flex', gap: 8, margin: 0, fontFamily: F.head, fontSize: 15 }}><Icon name="camera" size={17} color={C.accent} /> Progress Photos</h2>
      <button style={btn(true, true)} disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? 'Working...' : '+ Add Photo'}</button>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={event => { add(event.target.files?.[0]); event.target.value = '' }} />
    </div>
    {error && <div role="alert" style={{ fontSize: 12, color: C.orange, marginBottom: 12 }}>
      {error}{' '}<button style={btn(false, true)} onClick={load}>Retry photos</button>
    </div>}
    {!photos && !error && <p role="status">Loading photos...</p>}
    {photos?.length === 0 && <p style={{ color: C.textSub }}>No photos yet</p>}
    {first && latest && <>
      <div style={LBL}>First and latest</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
        {[first, latest].map(photo => <PhotoPreview key={photo.path} photo={photo} sign={sign} onOpen={open} comparison />)}
      </div>
    </>}
    <div style={{ display: 'grid', gridTemplateColumns: mobile ? 'repeat(3,1fr)' : 'repeat(5,1fr)', gap: 8 }}>
      {photos?.slice(0, limit).map(photo => <PhotoPreview key={photo.path} photo={photo} sign={sign} onOpen={open} />)}
    </div>
    {photos?.length > limit && <button style={btn(false, true)} onClick={() => setLimit(value => value + PAGE_SIZE)}>Show more photos</button>}
    {viewer && <div role="dialog" aria-modal="true" aria-label="Progress photo" onKeyDown={event => { if (event.key === 'Escape' && !busy) setViewer(null) }}
      style={{ position: 'fixed', inset: 0, background: '#000d', zIndex: 700, display: 'grid', alignContent: 'center', justifyItems: 'center', gap: 12, padding: 16 }}>
      <img src={viewer.url} alt={'Progress photo for ' + fmtDate(viewer.date)} style={{ maxWidth: '100%', maxHeight: '80vh', borderRadius: 14, objectFit: 'contain' }} />
      <div style={{ display: 'flex', gap: 12 }}>
        <a href={viewer.url} target="_blank" rel="noreferrer" style={btn(false, true)}>Open original</a>
        <button disabled={busy} style={{ ...btn(false, true), color: C.red }} onClick={() => remove(viewer)}>Delete photo</button>
        <button disabled={busy} style={btn(true, true)} autoFocus onClick={() => setViewer(null)}>Close</button>
      </div>
    </div>}
  </section>
}
