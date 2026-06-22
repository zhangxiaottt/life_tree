const DB_NAME = 'lifeTreeMedia'
const DB_VERSION = 1
const STORE = 'blobs'

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onerror = () => reject(new Error('IndexedDB open failed'))
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE)
      }
    }
    req.onsuccess = () => resolve(req.result)
  })
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(new Error('IndexedDB transaction aborted'))
  })
}

export async function putBlob(key, blob) {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  tx.objectStore(STORE).put(blob, key)
  await txDone(tx)
  db.close()
  return key
}

export async function getBlob(key) {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readonly')
  const req = tx.objectStore(STORE).get(key)
  const blob = await new Promise((resolve, reject) => {
    req.onerror = () => reject(new Error('IndexedDB get failed'))
    req.onsuccess = () => resolve(req.result || null)
  })
  db.close()
  return blob
}

export async function putValue(key, value) {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  tx.objectStore(STORE).put(value, key)
  await txDone(tx)
  db.close()
  return key
}

export async function getValue(key) {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readonly')
  const req = tx.objectStore(STORE).get(key)
  const value = await new Promise((resolve, reject) => {
    req.onerror = () => reject(new Error('IndexedDB get failed'))
    req.onsuccess = () => resolve(req.result || null)
  })
  db.close()
  return value
}

export async function deleteBlob(key) {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  tx.objectStore(STORE).delete(key)
  await txDone(tx)
  db.close()
}

export async function clearAllBlobs() {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  tx.objectStore(STORE).clear()
  await txDone(tx)
  db.close()
}

