import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import {
  buildAiDraft,
  createEmptyTreeProfile,
  defaultSpeciesLibrary,
  fruitEmotionPalette,
  loadLifeTree,
  newId,
  nowIso,
  saveLifeTree,
} from './lifeTreeData'
import TreeCanvas from './TreeCanvas'
import {
  blobToDataUrl,
  dataUrlToBlob,
  fileToDataUrl,
  imageFileToCompressedBlob,
  imageFileToCompressedDataUrl,
} from './mediaUtils'
import { clearAllBlobs, getValue, putBlob, putValue } from './idbMediaStore'
import { decryptBytes, decryptJson, deriveAesKeyFromPassphrase, encryptBytes, encryptJson } from './e2ee'

const SEC_ENABLED_KEY = 'lifeTree.secure.enabled'
const SEC_SALT_KEY = 'lifeTree.secure.saltB64'
const SEC_PAYLOAD_KEY = 'lifeTree.secure.payload'

function App() {
  const [secureEnabled, setSecureEnabled] = useState(() => localStorage.getItem(SEC_ENABLED_KEY) === '1')
  const [secureUnlocked, setSecureUnlocked] = useState(false)
  const [secureKey, setSecureKey] = useState(null)
  const [secureModalOpen, setSecureModalOpen] = useState(false)
  const [secureMode, setSecureMode] = useState('unlock') // setup | unlock
  const [pass1, setPass1] = useState('')
  const [pass2, setPass2] = useState('')
  const [secureError, setSecureError] = useState('')

  const [data, setData] = useState(() => (localStorage.getItem(SEC_ENABLED_KEY) === '1' ? null : loadLifeTree()))
  const [speciesLib] = useState(() => defaultSpeciesLibrary())
  const [route, setRoute] = useState(() =>
    localStorage.getItem(SEC_ENABLED_KEY) === '1' ? 'locked' : data ? 'tree' : 'onboarding',
  )

  // onboarding
  const [seedAnswers, setSeedAnswers] = useState(() => ({
    calm: 3,
    warmth: 3,
    memory: 3,
    growth: 3,
    nature: 3,
    solitude: 3,
  }))
  const [speciesQuery, setSpeciesQuery] = useState('')
  const [selectedSpeciesId, setSelectedSpeciesId] = useState(speciesLib[0]?.id ?? 'ginkgo')

  // tree view state
  const [filters, setFilters] = useState(() => ({
    personQuery: '',
    types: { photo: true, text: true, audio: true },
    emotion: 'all', // all | warm | cool
    from: '',
    to: '',
  }))
  const [activeBranchId, setActiveBranchId] = useState(null)
  const [branchCanvasPositions, setBranchCanvasPositions] = useState([])

  // modals
  const [branchModalOpen, setBranchModalOpen] = useState(false)
  const [branchNameDraft, setBranchNameDraft] = useState('')
  const [pendingBranchPoint, setPendingBranchPoint] = useState(null)

  const [fruitModal, setFruitModal] = useState(null) // { branchId }
  const [fruitType, setFruitType] = useState('photo')
  const [fruitText, setFruitText] = useState('')
  const [fruitFile, setFruitFile] = useState(null)
  const [fruitPreviewUrl, setFruitPreviewUrl] = useState('')
  const [audioMode, setAudioMode] = useState('record') // record | upload
  const [audioStatus, setAudioStatus] = useState('idle') // idle | recording | ready | error
  const [audioError, setAudioError] = useState('')
  const [audioSeconds, setAudioSeconds] = useState(0)
  const [audioBlobUrl, setAudioBlobUrl] = useState('')
  const [audioDataUrl, setAudioDataUrl] = useState('')
  const [audioBlob, setAudioBlob] = useState(null)
  const [audioMime, setAudioMime] = useState('')
  const audioRecorderRef = useRef(null)
  const audioStreamRef = useRef(null)
  const audioChunksRef = useRef([])
  const audioTimerRef = useRef(null)

  const [draftModal, setDraftModal] = useState(null) // { fruitId }
  const [draftText, setDraftText] = useState('')
  const [draftEmotion, setDraftEmotion] = useState('warm')

  const [detailModal, setDetailModal] = useState(null) // { fruitId }
  const [detailMediaUrl, setDetailMediaUrl] = useState('')
  const [detailMediaKind, setDetailMediaKind] = useState('') // photo | audio | ''
  const [migration, setMigration] = useState(() => ({
    running: false,
    done: 0,
    total: 0,
    faded: false,
  }))

  const stageRef = useRef(null)

  useEffect(() => {
    if (!data) return
    if (secureEnabled) {
      ;(async () => {
        if (!secureUnlocked || !secureKey) return
        const payload = await encryptJson(secureKey, data)
        localStorage.setItem(SEC_PAYLOAD_KEY, JSON.stringify(payload))
        localStorage.removeItem('lifeTree.v1')
      })()
      return
    }
    saveLifeTree(data)
  }, [data])

  useEffect(() => {
    if (secureEnabled) return
    let cancelled = false
    async function migrateLegacyDataUrlsToIdb() {
      if (!data?.fruits?.length) return

      // Batch migrate to avoid long UI stalls.
      const BATCH = 2
      let changed = false
      const nextFruits = [...data.fruits]
      const candidates = nextFruits.filter((f) => {
        if (!f || !f.content) return false
        if (f.type === 'photo') return !f.content.imageMediaKey && typeof f.content.imageDataUrl === 'string' && f.content.imageDataUrl.startsWith('data:')
        if (f.type === 'audio') return !f.content.audioMediaKey && typeof f.content.audioDataUrl === 'string' && f.content.audioDataUrl.startsWith('data:')
        return false
      })

      if (candidates.length) {
        setMigration({ running: true, done: 0, total: candidates.length, faded: false })
      } else {
        // Show a tiny "checked" hint so users know we looked.
        setMigration({ running: false, done: 1, total: 1, faded: false })
        window.setTimeout(() => {
          if (!cancelled) setMigration((m) => ({ ...m, faded: true }))
        }, 900)
        window.setTimeout(() => {
          if (!cancelled) setMigration((m) => ({ ...m, total: 0, done: 0 }))
        }, 1600)
      }
      let done = 0

      for (let i = 0; i < nextFruits.length; i++) {
        if (cancelled) return
        const f = nextFruits[i]

        if (f.type === 'photo') {
          const hasKey = Boolean(f.content?.imageMediaKey)
          const legacy = f.content?.imageDataUrl
          if (!hasKey && legacy && legacy.startsWith('data:')) {
            try {
              const blob = await dataUrlToBlob(legacy)
              const key = await putBlob(`photo_${f.id}`, blob)
              nextFruits[i] = {
                ...f,
                content: {
                  ...f.content,
                  imageMediaKey: key,
                  // Keep a tiny fallback only if you want; for MVP migration we drop it to save space.
                  imageDataUrl: '',
                },
              }
              changed = true
              done += 1
              setMigration((m) => (m.running ? { ...m, done } : m))
            } catch {
              // ignore single item failure
            }
          }
        }

        if (f.type === 'audio') {
          const hasKey = Boolean(f.content?.audioMediaKey)
          const legacy = f.content?.audioDataUrl
          if (!hasKey && legacy && legacy.startsWith('data:')) {
            try {
              const blob = await dataUrlToBlob(legacy)
              const key = await putBlob(`audio_${f.id}`, blob)
              nextFruits[i] = {
                ...f,
                content: {
                  ...f.content,
                  audioMediaKey: key,
                  audioDataUrl: '',
                },
              }
              changed = true
              done += 1
              setMigration((m) => (m.running ? { ...m, done } : m))
            } catch {
              // ignore
            }
          }
        }

        if (i % BATCH === 0) {
          // Yield back to the browser between small batches.
          await new Promise((r) => setTimeout(r, 0))
        }
      }

      if (cancelled) return
      if (changed) {
        setData((prev) => {
          if (!prev) return prev
          return { ...prev, fruits: nextFruits }
        })
      }

      if (candidates.length) {
        setMigration((m) => ({ ...m, running: false, done: m.total }))
        window.setTimeout(() => {
          if (!cancelled) setMigration((m) => ({ ...m, faded: true }))
        }, 1200)
        window.setTimeout(() => {
          if (!cancelled) setMigration((m) => ({ ...m, total: 0, done: 0 }))
        }, 2200)
      }
    }

    migrateLegacyDataUrlsToIdb()
    return () => {
      cancelled = true
    }
    // Intentionally only reacts to initial data load; setData inside will re-run saveLifeTree.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.createdAt])

  useEffect(() => {
    let cancelled = false
    async function loadDetailMedia() {
      if (!detailModal?.fruitId) {
        setDetailMediaKind('')
        if (detailMediaUrl) URL.revokeObjectURL(detailMediaUrl)
        setDetailMediaUrl('')
        return
      }
      const f = fruitById.get(detailModal.fruitId)
      if (!f) return

      const key =
        f.type === 'photo'
          ? f.content?.imageMediaKey
          : f.type === 'audio'
            ? f.content?.audioMediaKey
            : ''

      if (!key) {
        setDetailMediaKind('')
        if (detailMediaUrl) URL.revokeObjectURL(detailMediaUrl)
        setDetailMediaUrl('')
        return
      }

      try {
        const stored = await getValue(key)
        if (cancelled) return
        if (!stored) return
        if (detailMediaUrl) URL.revokeObjectURL(detailMediaUrl)
        let blob = null
        if (stored && stored.__enc && stored.payload) {
          if (!secureUnlocked || !secureKey) return
          const bytes = await decryptBytes(secureKey, stored.payload)
          blob = new Blob([bytes], { type: stored.mime || '' })
        } else {
          blob = stored instanceof Blob ? stored : null
        }
        if (!blob) return
        const url = URL.createObjectURL(blob)
        setDetailMediaUrl(url)
        setDetailMediaKind(f.type)
      } catch {
        // ignore; will fall back to legacy dataURL if present
      }
    }

    loadDetailMedia()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailModal?.fruitId])

  useEffect(() => {
    if (secureEnabled && !secureUnlocked) {
      if (route !== 'locked') setRoute('locked')
      return
    }
    if (data && route === 'onboarding') setRoute('tree')
  }, [data, route])

  const speciesList = useMemo(() => {
    const q = speciesQuery.trim().toLowerCase()
    if (!q) return speciesLib
    return speciesLib.filter((s) => {
      const hay = `${s.cn} ${s.en} ${(s.tags || []).join(' ')}`.toLowerCase()
      return hay.includes(q)
    })
  }, [speciesLib, speciesQuery])

  const branches = data?.branches ?? []
  const fruits = data?.fruits ?? []

  const fruitById = useMemo(() => {
    const m = new Map()
    for (const f of fruits) m.set(f.id, f)
    return m
  }, [fruits])

  const branchById = useMemo(() => {
    const m = new Map()
    for (const b of branches) m.set(b.id, b)
    return m
  }, [branches])

  const branchFruitCounts = useMemo(() => {
    const m = new Map()
    for (const b of branches) m.set(b.id, 0)
    for (const f of fruits) {
      if (f.status !== 'confirmed') continue
      m.set(f.branchId, (m.get(f.branchId) || 0) + 1)
    }
    return m
  }, [branches, fruits])

  const filteredConfirmedFruits = useMemo(() => {
    const { personQuery, types, emotion, from, to } = filters
    const q = personQuery.trim().toLowerCase()
    const fromT = from ? new Date(from).getTime() : null
    const toT = to ? new Date(to).getTime() : null

    return fruits
      .filter((f) => f.status === 'confirmed')
      .filter((f) => types[f.type])
      .filter((f) => (emotion === 'all' ? true : f.emotion === emotion))
      .filter((f) => {
        const t = new Date(f.createdAt).getTime()
        if (fromT && t < fromT) return false
        if (toT && t > toT) return false
        return true
      })
      .filter((f) => {
        if (!q) return true
        const b = branchById.get(f.branchId)
        const hay = `${b?.name || ''} ${f.summary || ''}`.toLowerCase()
        return hay.includes(q)
      })
  }, [filters, fruits, branchById])

  const treeAgeDays = useMemo(() => {
    if (!data?.createdAt) return 0
    const t0 = new Date(data.createdAt).getTime()
    const t1 = Date.now()
    return Math.max(0, Math.floor((t1 - t0) / (1000 * 60 * 60 * 24)))
  }, [data?.createdAt])

  const overallConfirmedCount = useMemo(() => filteredConfirmedFruits.length, [filteredConfirmedFruits.length])

  async function resetAll() {
    localStorage.removeItem('lifeTree.v1')
    localStorage.removeItem(SEC_PAYLOAD_KEY)
    try {
      await clearAllBlobs()
    } catch {
      // ignore
    }
    setData(null)
    setRoute('onboarding')
    setActiveBranchId(null)
    setDetailModal(null)
    setDraftModal(null)
    setFruitModal(null)
  }

  function openSecureSetup() {
    setSecureError('')
    setPass1('')
    setPass2('')
    setSecureMode('setup')
    setSecureModalOpen(true)
  }

  function openSecureUnlock() {
    setSecureError('')
    setPass1('')
    setPass2('')
    setSecureMode('unlock')
    setSecureModalOpen(true)
  }

  async function enableSecure() {
    try {
      setSecureError('')
      if (pass1.trim().length < 6) {
        setSecureError('鍙ｄ护鑷冲皯 6 浣嶃€?)
        return
      }
      if (pass1 !== pass2) {
        setSecureError('涓ゆ杈撳叆涓嶄竴鑷淬€?)
        return
      }
      const { key, saltB64 } = await deriveAesKeyFromPassphrase(pass1, null)
      localStorage.setItem(SEC_ENABLED_KEY, '1')
      localStorage.setItem(SEC_SALT_KEY, saltB64)
      setSecureEnabled(true)
      setSecureKey(key)
      setSecureUnlocked(true)
      setSecureModalOpen(false)

      const plain = loadLifeTree()
      const tree = data || plain
      if (tree) {
        const payload = await encryptJson(key, tree)
        localStorage.setItem(SEC_PAYLOAD_KEY, JSON.stringify(payload))
      }
      localStorage.removeItem('lifeTree.v1')
      setRoute(tree ? 'tree' : 'onboarding')
      if (tree && !data) setData(tree)
    } catch {
      setSecureError('寮€鍚け璐ワ紝璇烽噸璇曘€?)
    }
  }

  async function unlockSecure() {
    try {
      setSecureError('')
      const saltB64 = localStorage.getItem(SEC_SALT_KEY) || ''
      const { key } = await deriveAesKeyFromPassphrase(pass1, saltB64)
      const raw = localStorage.getItem(SEC_PAYLOAD_KEY)
      if (!raw) {
        setSecureKey(key)
        setSecureUnlocked(true)
        setSecureModalOpen(false)
        setRoute('onboarding')
        return
      }
      const payload = JSON.parse(raw)
      const tree = await decryptJson(key, payload)
      setSecureKey(key)
      setSecureUnlocked(true)
      setSecureModalOpen(false)
      setData(tree)
      setRoute('tree')
    } catch {
      setSecureError('瑙ｉ攣澶辫触锛氬彛浠や笉姝ｇ‘锛屾垨鏁版嵁宸叉崯鍧忋€?)
    }
  }

  function startTree() {
    const species = speciesLib.find((s) => s.id === selectedSpeciesId) || speciesLib[0]
    const next = createEmptyTreeProfile({ answers: seedAnswers, species })
    setData(next)
    setRoute('tree')
  }

  function openCreateBranchAtClick(e) {
    const el = stageRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width
    const y = (e.clientY - r.top) / r.height
    setPendingBranchPoint({ x, y })
    setBranchNameDraft('')
    setBranchModalOpen(true)
  }

  function createBranch() {
    const name = branchNameDraft.trim()
    if (!name) return
    const pt = pendingBranchPoint || { x: 0.6, y: 0.55 }
    const id = newId('branch')
    const branch = {
      id,
      name,
      createdAt: nowIso(),
      anchor: pt,
    }
    setData((prev) => ({
      ...prev,
      branches: [branch, ...(prev?.branches || [])],
      fruits: prev?.fruits || [],
    }))
    setBranchModalOpen(false)
    setPendingBranchPoint(null)
    setActiveBranchId(id)
  }

  function openAddFruit(branchId) {
    setFruitModal({ branchId })
    setFruitType('photo')
    setFruitText('')
    setFruitFile(null)
    setFruitPreviewUrl('')
    setAudioMode('record')
    setAudioStatus('idle')
    setAudioError('')
    setAudioSeconds(0)
    setAudioDataUrl('')
    setAudioBlob(null)
    setAudioMime('')
    if (audioBlobUrl) URL.revokeObjectURL(audioBlobUrl)
    setAudioBlobUrl('')
  }

  function stopAudioStream() {
    const stream = audioStreamRef.current
    if (stream) {
      for (const t of stream.getTracks()) t.stop()
    }
    audioStreamRef.current = null
  }

  async function startRecording() {
    try {
      setAudioError('')
      setAudioStatus('idle')
      setAudioSeconds(0)
      setAudioDataUrl('')
      setAudioMime('')
      if (audioBlobUrl) URL.revokeObjectURL(audioBlobUrl)
      setAudioBlobUrl('')

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      audioStreamRef.current = stream

      const preferred = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ]
      const mimeType = preferred.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || ''
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      audioRecorderRef.current = rec
      audioChunksRef.current = []

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data)
      }

      rec.onstop = async () => {
        try {
          const blob = new Blob(audioChunksRef.current, { type: rec.mimeType || 'audio/webm' })
          const url = URL.createObjectURL(blob)
          setAudioBlobUrl(url)
          setAudioBlob(blob)
          setAudioMime(blob.type || rec.mimeType || 'audio/webm')
          const dataUrl = await blobToDataUrl(blob)
          setAudioDataUrl(dataUrl)
          setAudioStatus('ready')
        } catch (e) {
          setAudioStatus('error')
          setAudioError('褰曢煶淇濆瓨澶辫触锛岃閲嶈瘯鎴栨敼鐢ㄤ笂浼犻煶棰戞枃浠躲€?)
        } finally {
          stopAudioStream()
        }
      }

      rec.start()
      setAudioStatus('recording')
      audioTimerRef.current = window.setInterval(() => {
        setAudioSeconds((s) => s + 1)
      }, 1000)
    } catch (e) {
      setAudioStatus('error')
      setAudioError('鏃犳硶寮€濮嬪綍闊筹細璇峰厑璁告祻瑙堝櫒楹﹀厠椋庢潈闄愶紝鎴栨敼鐢ㄤ笂浼犻煶棰戞枃浠躲€?)
      stopAudioStream()
    }
  }

  function stopRecording() {
    const rec = audioRecorderRef.current
    if (audioTimerRef.current) {
      window.clearInterval(audioTimerRef.current)
      audioTimerRef.current = null
    }
    if (rec && rec.state === 'recording') {
      rec.stop()
    } else {
      stopAudioStream()
    }
    setAudioStatus((s) => (s === 'recording' ? 'idle' : s))
  }

  function formatSeconds(s) {
    const mm = String(Math.floor(s / 60)).padStart(2, '0')
    const ss = String(s % 60).padStart(2, '0')
    return `${mm}:${ss}`
  }

  async function createDraftFruit() {
    if (!fruitModal?.branchId) return
    const branch = branchById.get(fruitModal.branchId)
    if (!branch) return
    const id = newId('fruit')
    const fileName = fruitFile?.name || ''

    let imageDataUrl = ''
    let imageMediaKey = ''
    if (fruitType === 'photo' && fruitFile) {
      try {
        const blob = await imageFileToCompressedBlob(fruitFile, { maxSide: 1600, quality: 0.82 })
        if (secureEnabled && secureUnlocked && secureKey) {
          const bytes = new Uint8Array(await blob.arrayBuffer())
          const payload = await encryptBytes(secureKey, bytes)
          imageMediaKey = await putValue(`photo_${id}`, { __enc: true, payload, mime: blob.type || '' })
        } else {
          imageMediaKey = await putBlob(`photo_${id}`, blob)
        }
        imageDataUrl = await imageFileToCompressedDataUrl(fruitFile, { maxSide: 1600, quality: 0.82 })
      } catch {
        imageDataUrl = ''
        imageMediaKey = ''
      }
    }

    let audioFinalDataUrl = ''
    let audioFinalMime = ''
    let audioMediaKey = ''
    if (fruitType === 'audio') {
      if (audioMode === 'record') {
        audioFinalDataUrl = audioDataUrl
        audioFinalMime = audioMime
        if (audioBlob) {
          try {
            if (secureEnabled && secureUnlocked && secureKey) {
              const bytes = new Uint8Array(await audioBlob.arrayBuffer())
              const payload = await encryptBytes(secureKey, bytes)
              audioMediaKey = await putValue(`audio_${id}`, { __enc: true, payload, mime: audioBlob.type || '' })
            } else {
              audioMediaKey = await putBlob(`audio_${id}`, audioBlob)
            }
          } catch {
            audioMediaKey = ''
          }
        }
      } else if (audioMode === 'upload' && fruitFile) {
        try {
          audioFinalDataUrl = await fileToDataUrl(fruitFile)
          audioFinalMime = fruitFile.type || 'audio/*'
          try {
            if (secureEnabled && secureUnlocked && secureKey) {
              const bytes = new Uint8Array(await fruitFile.arrayBuffer())
              const payload = await encryptBytes(secureKey, bytes)
              audioMediaKey = await putValue(`audio_${id}`, { __enc: true, payload, mime: fruitFile.type || '' })
            } else {
              audioMediaKey = await putBlob(`audio_${id}`, fruitFile)
            }
          } catch {
            audioMediaKey = ''
          }
        } catch {
          audioFinalDataUrl = ''
        }
      }
    }

    const { draft, emotion } = buildAiDraft({
      type: fruitType,
      personName: branch.name,
      text: fruitText,
      fileName,
    })

    const fruit = {
      id,
      branchId: branch.id,
      type: fruitType,
      createdAt: nowIso(),
      status: 'draft', // draft | confirmed
      draftSummary: draft,
      draftEmotion: emotion,
      summary: '',
      emotion: emotion,
      content: {
        text: fruitType === 'text' ? fruitText : '',
        imageDataUrl: fruitType === 'photo' ? imageDataUrl : '',
        imageMediaKey: fruitType === 'photo' ? imageMediaKey : '',
        audioDataUrl: fruitType === 'audio' ? audioFinalDataUrl : '',
        audioMediaKey: fruitType === 'audio' ? audioMediaKey : '',
        audioMime: fruitType === 'audio' ? audioFinalMime : '',
        audioSeconds: fruitType === 'audio' ? audioSeconds : 0,
        fileName,
        fileType: fruitFile?.type || '',
        fileSize: fruitFile?.size || 0,
      },
    }

    setData((prev) => ({
      ...prev,
      fruits: [fruit, ...(prev?.fruits || [])],
    }))
    setFruitModal(null)
    setDraftModal({ fruitId: id })
    setDraftText(draft)
    setDraftEmotion(emotion)
  }

  function confirmDraftFruit() {
    if (!draftModal?.fruitId) return
    const id = draftModal.fruitId
    const summary = draftText.trim()
    setData((prev) => ({
      ...prev,
      fruits: (prev?.fruits || []).map((f) => {
        if (f.id !== id) return f
        return {
          ...f,
          status: 'confirmed',
          summary,
          emotion: draftEmotion,
          confirmedAt: nowIso(),
        }
      }),
    }))
    setDraftModal(null)
  }

  function discardDraftFruit() {
    if (!draftModal?.fruitId) return
    const id = draftModal.fruitId
    setData((prev) => ({
      ...prev,
      fruits: (prev?.fruits || []).filter((f) => f.id !== id),
    }))
    setDraftModal(null)
  }

  function openFruitDetail(fruitId) {
    setDetailModal({ fruitId })
  }

  const stageTone = useMemo(() => {
    if (!detailModal?.fruitId) return null
    const f = fruitById.get(detailModal.fruitId)
    if (!f) return null
    return f.emotion
  }, [detailModal?.fruitId, fruitById])

  const stageToneStyle = useMemo(() => {
    if (!stageTone) return null
    const p = fruitEmotionPalette(stageTone)
    return {
      background:
        stageTone === 'cool'
          ? `radial-gradient(900px 520px at 50% 10%, ${p.aura2}, transparent 58%),
             radial-gradient(900px 600px at 50% 88%, ${p.aura}, transparent 62%),
             linear-gradient(180deg, rgba(251, 247, 239, 0.25), rgba(246, 239, 225, 0.88))`
          : `radial-gradient(900px 520px at 50% 10%, ${p.aura}, transparent 58%),
             radial-gradient(900px 600px at 50% 88%, ${p.aura2}, transparent 62%),
             linear-gradient(180deg, rgba(251, 247, 239, 0.25), rgba(246, 239, 225, 0.88))`,
      transition: 'background 1200ms ease',
    }
  }, [stageTone])

  return (
    <div className="lt-app">
      <header className="lt-topbar">
        <div className="lt-brand">
          <h1>鐢熷懡鏍?/h1>
          <div className="sub">
            {route === 'onboarding' ? '骞艰嫍闃舵 路 鍏堝洖绛斿嚑閬撹交闂' : '鎱㈡參闀垮ぇ 路 鍥炲繂浼氬彂鍏?}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {secureEnabled ? (
            secureUnlocked ? (
              <button
                type="button"
                className="lt-btn"
                title="宸茶В閿侊紙鏈湴绔埌绔姞瀵嗭級"
                onClick={() => {
                  setSecureUnlocked(false)
                  setSecureKey(null)
                  setData(null)
                  setRoute('locked')
                }}
              >
                闅愮閿侊細宸茶В閿?              </button>
            ) : (
              <button type="button" className="lt-btn primary" onClick={() => openSecureUnlock()}>
                瑙ｉ攣闅愮閿?              </button>
            )
          ) : (
            <button type="button" className="lt-btn primary" onClick={() => openSecureSetup()}>
              寮€鍚殣绉侀攣
            </button>
          )}
          {migration.total ? (
            <div
              className="lt-pill"
              style={{
                opacity: migration.faded ? 0 : 1,
                transition: 'opacity 900ms ease',
              }}
              title="鎶婃棫鐨勫獟浣撴牸寮忔暣鐞嗚繘 IndexedDB锛堟洿鑰愮敤锛?
            >
              <span>{migration.running ? '姝ｅ湪鏁寸悊鍥炲繂' : '鍥炲繂宸叉暣鐞嗗ソ'}</span>
              <strong>
                {migration.done}/{migration.total}
              </strong>
            </div>
          ) : null}
          {data ? (
            <div className="lt-pill" title="鍙粺璁″凡纭鎸備笂鐨勬灉瀹?>
              <span>宸茬‘璁?/span>
              <strong>{overallConfirmedCount}</strong>
              <span>鏋氭灉瀹?/span>
            </div>
          ) : null}
          {data ? (
            <button type="button" className="lt-btn danger" onClick={resetAll} title="娓呯┖鏈湴鏁版嵁锛圡VP 浠呮湰鍦帮級">
              閲嶆柊寮€濮?            </button>
          ) : null}
        </div>
      </header>

      {route === 'locked' ? (
        <div className="lt-layout" style={{ gridTemplateColumns: '1fr' }}>
          <section className="lt-card">
            <div className="hd">
              <div className="title">闅愮閿?/div>
              <div className="hint">浣犵殑鍥炲繂鍙湪浣犺В閿佸悗鎵嶄細琚鍙栥€?/div>
            </div>
            <div className="bd">
              <div className="lt-label">
                褰撳墠宸插紑鍚鍒扮鍔犲瘑锛堟湰鍦帮級銆傝杈撳叆鍙ｄ护瑙ｉ攣锛涘彛浠や笉浼氫笂浼狅紝涔熸棤娉曟壘鍥炪€?              </div>
              <div style={{ height: 12 }} />
              <button type="button" className="lt-btn primary" onClick={() => openSecureUnlock()}>
                绔嬪嵆瑙ｉ攣
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {route === 'onboarding' ? (
        <div className="lt-layout" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <section className="lt-card">
            <div className="hd">
              <div className="title">鍏堝洖绛?6 閬撹交闂嵎</div>
              <div className="hint">瀹冨彧鐢ㄦ潵鐢熸垚鈥滃垵濮嬫爲鐨勬皵璐ㄢ€濓紝涓嶄細鏇夸綘涓嬬粨璁恒€?/div>
            </div>
            <div className="bd">
              {[
                { k: 'calm', t: '姝ゅ埢浣犳洿闇€瑕侊細瀹夊畾涓庣紦鎱? },
                { k: 'warmth', t: '浣犳洿鍋忕埍锛氭俯鏆栫殑闈犺繎' },
                { k: 'memory', t: '鍥炲繂瀵逛綘鑰岃█锛氶噸瑕佷笖鏌旇蒋' },
                { k: 'growth', t: '浣犲笇鏈涜繖妫垫爲锛氭參鎱㈠彉寰楄寕鐩? },
                { k: 'nature', t: '鑷劧鐨勬皵鎭細鑳借浣犲畨蹇? },
                { k: 'solitude', t: '浣犱篃鐝嶆儨锛氬畨闈欑殑鐙' },
              ].map((q) => (
                <div key={q.k} className="lt-field">
                  <div className="lt-label">{q.t}</div>
                  <input
                    className="lt-input"
                    type="range"
                    min="1"
                    max="5"
                    step="1"
                    value={seedAnswers[q.k]}
                    onChange={(e) => setSeedAnswers((p) => ({ ...p, [q.k]: Number(e.target.value) }))}
                  />
                </div>
              ))}
              <div className="lt-divider" />
              <div className="lt-label">鎻愮ず锛氫綘闅忔椂鍙互鍥炲埌杩欓噷鍐嶇敓鎴愪竴妫垫柊鐨勬爲锛圡VP 鍏堟湰鍦板瓨鍌級銆?/div>
            </div>
          </section>

          <section className="lt-card">
            <div className="hd">
              <div className="title">閫夋嫨鏍戠锛堟敮鎸佹悳绱級</div>
              <div className="hint">绯荤粺浼氭帹鑽愶紝浣嗘渶缁堢敱浣犲喅瀹氥€?/div>
            </div>
            <div className="bd">
              <div className="lt-field">
                <div className="lt-label">鎼滅储鏍戠鎴栧叧閿瘝</div>
                <input
                  className="lt-input"
                  value={speciesQuery}
                  onChange={(e) => setSpeciesQuery(e.target.value)}
                  placeholder="渚嬪锛氶摱鏉忋€佸畧鎶ゃ€佺澶┿€佸北椋庘€?
                />
              </div>
              <div className="lt-tagRow">
                {speciesList.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`lt-tag ${selectedSpeciesId === s.id ? 'selected' : ''}`}
                    onClick={() => setSelectedSpeciesId(s.id)}
                    title={(s.tags || []).join(' 路 ')}
                  >
                    <span style={{ fontWeight: 650 }}>{s.cn}</span>
                    <span style={{ fontSize: 12, color: 'rgba(42,42,42,0.65)' }}>{s.en}</span>
                  </button>
                ))}
              </div>
              <div className="lt-divider" />
              <button type="button" className="lt-btn primary" onClick={startTree} style={{ width: '100%' }}>
                鐢熸垚鎴戠殑骞艰嫍
              </button>
              <div className="lt-label" style={{ marginTop: 10 }}>
                閲嶈鍘熷垯锛欰I 鐢熸垚鐨勮蹇嗘€荤粨姘歌繙鏄崏绋匡紝蹇呴』浣犵‘璁ゅ悗鎵嶄細鈥滄寕涓婃灊澶粹€濄€?              </div>
            </div>
          </section>
        </div>
      ) : (
        <div className="lt-layout">
          <aside className="lt-card">
            <div className="hd">
              <div className="title">鎼滅储涓庣瓫閫?/div>
              <div className="hint">鎸変汉鍚嶏紙鏍戞灊锛夈€佺被鍨嬨€佹椂闂磋寖鍥淬€佹儏缁壊璋冦€?/div>
            </div>
            <div className="bd">
              <div className="lt-field">
                <div className="lt-label">浜哄悕 / 鍏抽敭璇?/div>
                <input
                  className="lt-input"
                  value={filters.personQuery}
                  onChange={(e) => setFilters((p) => ({ ...p, personQuery: e.target.value }))}
                  placeholder="渚嬪锛氬濡?/ 2024 绉嬪ぉ / 灞遍《鈥?
                />
              </div>
              <div className="lt-field">
                <div className="lt-label">鏋滃疄绫诲瀷</div>
                <div className="lt-tagRow">
                  {[
                    { k: 'photo', t: '鐓х墖' },
                    { k: 'text', t: '鏂囧瓧' },
                    { k: 'audio', t: '璇煶' },
                  ].map((t) => (
                    <button
                      key={t.k}
                      type="button"
                      className={`lt-tag ${filters.types[t.k] ? 'selected' : ''}`}
                      onClick={() => setFilters((p) => ({ ...p, types: { ...p.types, [t.k]: !p.types[t.k] } }))}
                    >
                      {t.t}
                    </button>
                  ))}
                </div>
              </div>
              <div className="lt-field">
                <div className="lt-label">鎯呯华鑹茶皟</div>
                <select
                  className="lt-select"
                  value={filters.emotion}
                  onChange={(e) => setFilters((p) => ({ ...p, emotion: e.target.value }))}
                >
                  <option value="all">鍏ㄩ儴锛堟殩涓庡喎閮界編锛?/option>
                  <option value="warm">鏆栬壊锛氭榛?/ 鏆栫矇 / 閲戣壊</option>
                  <option value="cool">鍐疯壊锛氭贰钃?/ 娴呯传 / 閾剁伆</option>
                </select>
              </div>
              <div className="lt-field" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <div className="lt-label">浠?/div>
                  <input
                    className="lt-input"
                    type="date"
                    value={filters.from}
                    onChange={(e) => setFilters((p) => ({ ...p, from: e.target.value }))}
                  />
                </div>
                <div>
                  <div className="lt-label">鍒?/div>
                  <input
                    className="lt-input"
                    type="date"
                    value={filters.to}
                    onChange={(e) => setFilters((p) => ({ ...p, to: e.target.value }))}
                  />
                </div>
              </div>

              <div className="lt-divider" />
              <div className="lt-label">
                浣犵殑鏍戦緞锛?strong>{treeAgeDays}</strong> 澶?路 鏍戠锛?strong>{data?.profile?.species?.cn}</strong>
              </div>
              <div className="lt-label" style={{ marginTop: 8 }}>
                灏忔彁绀猴細鍦ㄥ彸渚ф爲鐨勭┖鐧藉鐐瑰嚮鍗冲彲鏂板缓鏍戞灊銆?              </div>
            </div>
          </aside>

          <main className="lt-card">
            <div className="hd">
              <div className="title">鎴戠殑鐢熷懡鏍?/div>
              <div className="hint">
                姣忔牴鏋濋兘浼氫繚鎸佽嚜鐒剁殑缇庢劅锛涚箒鑼傜敱鈥滃凡纭鐨勫洖蹇嗘暟閲忊€濋┍鍔紝浣嗗皯涔熶笉浼氭灟钀庛€?              </div>
            </div>
            <div className="bd">
              <div
                className="lt-treeStage"
                ref={stageRef}
                style={stageToneStyle || undefined}
                role="application"
                aria-label="生命树画布"
              >
                <TreeCanvas
                  dataBranches={branches}
                  fruitCounts={branchFruitCounts}
                  activeBranchId={activeBranchId}
                  onBranchClick={(id) => setActiveBranchId(id)}
                  onBranchPositions={setBranchCanvasPositions}
                  onBlankClick={openCreateBranchAtClick}
                  style={{ position: "absolute", inset: 0 }}
                />

                {branches.map((b) => {
                  const pos = branchCanvasPositions.find(p => p.id === b.id)
                  const ax = pos ? (pos.x / pos.w) : (b.anchor?.x ?? 0.6)
                  const ay = pos ? (pos.y / pos.h) : (b.anchor?.y ?? 0.52)

                  return (
                    <div key={b.id} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
                      <button
                        type="button"
                        className="lt-btn"
                        style={{
                          position: "absolute",
                          left: pos ? pos.x - 56 : String(ax * 100) + "%",
                          top: pos ? pos.y - 18 : String(ay * 100) + "%",
                          transform: pos ? "none" : "translate(-56px, -18px)",
                          padding: "7px 10px",
                          borderRadius: 999,
                          background: activeBranchId === b.id ? "rgba(216,177,90,0.18)" : "rgba(251,247,239,0.88)",
                          pointerEvents: "auto",
                        }}
                        onClick={(e) => {
                          e.stopPropagation()
                          setActiveBranchId(b.id)
                        }}
                        title={b.name}
                      >
                        <span style={{ fontWeight: 650 }}>{b.name}</span>
                        <span style={{ marginLeft: 8, fontSize: 12, color: "rgba(42,42,42,0.66)" }}>
                          {branchFruitCounts.get(b.id) || 0}
                        </span>
                      </button>

                      {filteredConfirmedFruits
                        .filter((f) => f.branchId === b.id)
                        .slice(0, 10)
                        .map((f, idx) => {
                          const p = fruitEmotionPalette(f.emotion)
                          const dx = (idx % 5) * 22 - 44
                          const dy = Math.floor(idx / 5) * 22 + 26
                          const glyph = f.type === "photo" ? "📲" : f.type === "audio" ? "🎵" : "✏"
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                openFruitDetail(f.id)
                              }}
                              title="点击慢慢品味这枚果实"
                              className={`lt-fruit ${f.emotion} type-${f.type}`}
                              data-glyph={glyph}
                              style={{
                                position: "absolute",
                                left: pos ? pos.x + dx : `calc(${ax * 100}% + ${dx}px)`,
                                top: pos ? pos.y + dy : `calc(${ay * 100}% + ${dy}px)`,
                                ["--aura"]: p.aura,
                                ["--aura2"]: p.aura2,
                                ["--solid"]: p.solid,
                                pointerEvents: "auto",
                              }}
                            />
                          )
                        })}
                    </div>
                  )
                })}

                {activeBranchId ? (
                  <div style={{ position: "absolute", right: 14, bottom: 14, display: "flex", gap: 10 }}>
                    <button
                      type="button"
                      className="lt-btn primary"
                      onClick={(e) => {
                        e.stopPropagation()
                        openAddFruit(activeBranchId)
                      }}
                    >
                      给这根枝挂一枚果实
                    </button>
                    <button
                      type="button"
                      className="lt-btn"
                      onClick={(e) => {
                        e.stopPropagation()
                        setActiveBranchId(null)
                      }}
                    >
                      取消选中
                    </button>
                  </div>
                ) : (
                  <div style={{ position: "absolute", right: 14, bottom: 14 }}>
                    <div className="lt-pill">点击空白处新建树枝</div>
                  </div>
                )}
              </div><div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
                <div className="lt-label">
                  鑽夌鍖猴紙涓嶄細鑷姩涓婃灊锛夛細褰撳墠鍏辨湁{' '}
                  <strong>{fruits.filter((f) => f.status === 'draft').length}</strong> 鏋氬緟纭鐨勬灉瀹炶崏绋裤€?                </div>
                <div className="lt-tagRow">
                  {fruits
                    .filter((f) => f.status === 'draft')
                    .slice(0, 6)
                    .map((f) => {
                      const b = branchById.get(f.branchId)
                      return (
                        <button
                          key={f.id}
                          type="button"
                          className="lt-tag"
                          onClick={() => {
                            setDraftModal({ fruitId: f.id })
                            setDraftText(f.draftSummary || '')
                            setDraftEmotion(f.draftEmotion || f.emotion || 'warm')
                          }}
                        >
                          <span className={`lt-fruitDot ${f.draftEmotion || 'warm'}`} />
                          <span style={{ fontWeight: 650 }}>{b?.name || '鏌愪汉'}</span>
                          <span style={{ fontSize: 12, color: 'rgba(42,42,42,0.65)' }}>
                            {f.type === 'photo' ? '鐓х墖' : f.type === 'audio' ? '璇煶' : '鏂囧瓧'}
                          </span>
                        </button>
                      )
                    })}
                </div>
              </div>
            </div>
          </main>
        </div>
      )}

      {secureModalOpen ? (
        <div className="lt-modalOverlay" onClick={() => setSecureModalOpen(false)} role="dialog" aria-modal="true">
          <div className="lt-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hd">
              <div className="title">{secureMode === 'setup' ? '寮€鍚殣绉侀攣锛堢鍒扮鍔犲瘑锛? : '瑙ｉ攣闅愮閿?}</div>
              <button type="button" className="lt-btn" onClick={() => setSecureModalOpen(false)}>
                鍏抽棴
              </button>
            </div>
            <div className="bd">
              {secureMode === 'setup' ? (
                <>
                  <div className="lt-label">
                    閲嶈锛氬彛浠?strong>鏃犳硶鎵惧洖</strong>銆傚繕璁板彛浠ゅ氨绛変簬澶卞幓杩欐５鏍戠殑璁块棶鏉冿紙鏈湴 E2EE 鐨勪唬浠凤級銆?                  </div>
                  <div style={{ height: 12 }} />
                  <div className="lt-field">
                    <div className="lt-label">璁剧疆鍙ｄ护</div>
                    <input
                      className="lt-input"
                      type="password"
                      value={pass1}
                      onChange={(e) => setPass1(e.target.value)}
                      placeholder="鑷冲皯 6 浣?
                      autoFocus
                    />
                  </div>
                  <div className="lt-field">
                    <div className="lt-label">鍐嶆杈撳叆</div>
                    <input
                      className="lt-input"
                      type="password"
                      value={pass2}
                      onChange={(e) => setPass2(e.target.value)}
                      placeholder="纭鍙ｄ护"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="lt-field">
                    <div className="lt-label">杈撳叆鍙ｄ护瑙ｉ攣</div>
                    <input
                      className="lt-input"
                      type="password"
                      value={pass1}
                      onChange={(e) => setPass1(e.target.value)}
                      placeholder="浣犵殑鍙ｄ护"
                      autoFocus
                    />
                  </div>
                </>
              )}

              {secureError ? <div className="lt-label" style={{ color: 'rgba(106,76,51,0.92)' }}>{secureError}</div> : null}
            </div>
            <div className="ft">
              <button type="button" className="lt-btn" onClick={() => setSecureModalOpen(false)}>
                鍙栨秷
              </button>
              {secureMode === 'setup' ? (
                <button type="button" className="lt-btn primary" onClick={enableSecure}>
                  寮€鍚?                </button>
              ) : (
                <button type="button" className="lt-btn primary" onClick={unlockSecure}>
                  瑙ｉ攣
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {branchModalOpen ? (
        <div className="lt-modalOverlay" onClick={() => setBranchModalOpen(false)} role="dialog" aria-modal="true">
          <div className="lt-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hd">
              <div className="title">鏂板缓涓€鏍规爲鏋?/div>
              <button type="button" className="lt-btn" onClick={() => setBranchModalOpen(false)}>
                鍏抽棴
              </button>
            </div>
            <div className="bd">
              <div className="lt-field">
                <div className="lt-label">瀵规柟鐨勫悕瀛楁垨鏄电О</div>
                <input
                  className="lt-input"
                  value={branchNameDraft}
                  onChange={(e) => setBranchNameDraft(e.target.value)}
                  placeholder="渚嬪锛氬濡?/ 闃挎辰 / 楂樹腑鍚屾鈥?
                  autoFocus
                />
              </div>
              <div className="lt-label">杩欐牴鏋濅笉浼氣€滆鏋悗鍖栤€濄€傚嵆渚垮洖蹇嗗緢灏戯紝瀹冧篃浼氫繚鎸佸畨闈欑殑缇庛€?/div>
            </div>
            <div className="ft">
              <button type="button" className="lt-btn" onClick={() => setBranchModalOpen(false)}>
                鍏堜笉鍒涘缓
              </button>
              <button type="button" className="lt-btn primary" onClick={createBranch} disabled={!branchNameDraft.trim()}>
                鍒涘缓
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {fruitModal ? (
        <div className="lt-modalOverlay" onClick={() => setFruitModal(null)} role="dialog" aria-modal="true">
          <div className="lt-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hd">
              <div className="title">鎸傝浇涓€鏋氬洖蹇嗘灉瀹?/div>
              <button type="button" className="lt-btn" onClick={() => setFruitModal(null)}>
                鍏抽棴
              </button>
            </div>
            <div className="bd">
              <div className="lt-field">
                <div className="lt-label">鏋滃疄绫诲瀷</div>
                <select
                  className="lt-select"
                  value={fruitType}
                  onChange={(e) => {
                    const v = e.target.value
                    setFruitType(v)
                    setFruitFile(null)
                    setFruitText('')
                    if (fruitPreviewUrl) URL.revokeObjectURL(fruitPreviewUrl)
                    setFruitPreviewUrl('')
                    setAudioMode('record')
                    setAudioStatus('idle')
                    setAudioError('')
                    setAudioSeconds(0)
                    setAudioDataUrl('')
                    setAudioMime('')
                    if (audioBlobUrl) URL.revokeObjectURL(audioBlobUrl)
                    setAudioBlobUrl('')
                  }}
                >
                  <option value="photo">鐓х墖</option>
                  <option value="text">鏂囧瓧</option>
                  <option value="audio">璇煶锛堝彲褰曢煶 / 鍙笂浼狅級</option>
                </select>
              </div>
              <div className="lt-field">
                <div className="lt-label">鍐呭</div>
                {fruitType === 'text' ? (
                  <textarea
                    className="lt-textarea"
                    value={fruitText}
                    onChange={(e) => setFruitText(e.target.value)}
                    placeholder="鍐欎笅涓€娈典綘鎰挎剰鐣欏瓨鐨勬枃瀛椻€?
                  />
                ) : (
                  <>
                    {fruitType === 'audio' ? (
                      <div style={{ display: 'grid', gap: 10 }}>
                        <div className="lt-tagRow">
                          <button
                            type="button"
                            className={`lt-tag ${audioMode === 'record' ? 'selected' : ''}`}
                            onClick={() => {
                              setAudioMode('record')
                              setFruitFile(null)
                              setAudioError('')
                            }}
                          >
                            褰曢煶
                          </button>
                          <button
                            type="button"
                            className={`lt-tag ${audioMode === 'upload' ? 'selected' : ''}`}
                            onClick={() => {
                              setAudioMode('upload')
                              setAudioError('')
                              if (audioTimerRef.current) {
                                window.clearInterval(audioTimerRef.current)
                                audioTimerRef.current = null
                              }
                              try {
                                const rec = audioRecorderRef.current
                                if (rec && rec.state === 'recording') rec.stop()
                              } catch {}
                              stopAudioStream()
                              setAudioStatus('idle')
                            }}
                          >
                            涓婁紶闊抽
                          </button>
                          <div className="lt-pill" style={{ marginLeft: 'auto' }}>
                            鏃堕暱 {formatSeconds(audioSeconds)}
                          </div>
                        </div>

                        {audioMode === 'record' ? (
                          <div
                            style={{
                              borderRadius: 18,
                              border: '1px solid rgba(84,64,43,0.14)',
                              background: 'rgba(251,247,239,0.70)',
                              padding: 12,
                              display: 'grid',
                              gap: 10,
                            }}
                          >
                            <div className="lt-label">
                              褰曢煶浼氬厛鐢熸垚鑽夌锛岀‘璁ゅ悗鎵嶄細鎸備笂鏋濆ご銆備綘涔熷彲浠ヨˉ涓€鍙ュ皬娉ㄩ噴璁?AI 鏇磋创杩戜綘鐨勮姘斻€?                            </div>
                            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                              {audioStatus !== 'recording' ? (
                                <button type="button" className="lt-btn primary" onClick={startRecording}>
                                  寮€濮嬪綍闊?                                </button>
                              ) : (
                                <button type="button" className="lt-btn primary" onClick={stopRecording}>
                                  鍋滄褰曢煶
                                </button>
                              )}
                              <button
                                type="button"
                                className="lt-btn"
                                onClick={() => {
                                  setAudioSeconds(0)
                                  setAudioDataUrl('')
                                  setAudioMime('')
                                  setAudioError('')
                                  if (audioBlobUrl) URL.revokeObjectURL(audioBlobUrl)
                                  setAudioBlobUrl('')
                                  setAudioStatus('idle')
                                }}
                                disabled={audioStatus === 'recording'}
                              >
                                閲嶆柊褰曚竴娈?                              </button>
                            </div>
                            {audioError ? <div className="lt-label" style={{ color: 'rgba(106,76,51,0.92)' }}>{audioError}</div> : null}
                            {audioBlobUrl ? (
                              <audio controls src={audioBlobUrl} style={{ width: '100%' }}>
                                浣犵殑娴忚鍣ㄤ笉鏀寔闊抽鎾斁銆?                              </audio>
                            ) : null}
                          </div>
                        ) : (
                          <div style={{ display: 'grid', gap: 10 }}>
                            <input
                              className="lt-input"
                              type="file"
                              accept="audio/*"
                              onChange={(e) => {
                                const f = e.target.files?.[0] || null
                                setFruitFile(f)
                              }}
                            />
                            <div className="lt-label">涓婁紶鐨勯煶棰戝湪纭鍚庝細淇濆瓨鍦ㄦ湰鍦帮紙MVP锛夈€?/div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <input
                        className="lt-input"
                        type="file"
                        accept={fruitType === 'photo' ? 'image/*' : 'audio/*'}
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null
                          setFruitFile(f)
                          if (fruitType === 'photo') {
                            if (fruitPreviewUrl) URL.revokeObjectURL(fruitPreviewUrl)
                            setFruitPreviewUrl(f ? URL.createObjectURL(f) : '')
                          } else {
                            if (fruitPreviewUrl) URL.revokeObjectURL(fruitPreviewUrl)
                            setFruitPreviewUrl('')
                          }
                        }}
                      />
                    )}
                    {fruitType === 'photo' && fruitPreviewUrl ? (
                      <div
                        style={{
                          borderRadius: 18,
                          border: '1px solid rgba(84,64,43,0.14)',
                          background: 'rgba(251,247,239,0.70)',
                          padding: 10,
                        }}
                      >
                        <img
                          src={fruitPreviewUrl}
                          alt="鐓х墖棰勮"
                          style={{
                            width: '100%',
                            maxHeight: 260,
                            objectFit: 'cover',
                            borderRadius: 14,
                            display: 'block',
                          }}
                        />
                        <div className="lt-label" style={{ marginTop: 8 }}>
                          棰勮浠呯敤浜庢鍒荤‘璁わ紱纭鎸備笂鍚庝細浠ュ帇缂╁悗鐨勫舰寮忎繚瀛樺湪鏈湴銆?                        </div>
                      </div>
                    ) : null}
                    <textarea
                      className="lt-textarea"
                      value={fruitText}
                      onChange={(e) => setFruitText(e.target.value)}
                      placeholder="鍙€夛細琛ュ厖涓€鍙ュ皬娉ㄩ噴锛屽府鍔?AI 鏇磋创杩戜綘鐨勮姘斺€?
                    />
                  </>
                )}
              </div>
              <div className="lt-label">
                鎻愰啋锛氱郴缁熶細鐢熸垚涓€寮犫€滄俯鏆栫殑璁板繂鎬荤粨鍗＄墖鈥濓紝浣嗗畠姘歌繙鏄?strong>鑽夌</strong>锛屽繀椤讳綘纭/淇敼鍚庢墠浼氭寕涓婃灊澶淬€?              </div>
            </div>
            <div className="ft">
              <button type="button" className="lt-btn" onClick={() => setFruitModal(null)}>
                鍏堜笉鎸?              </button>
              <button
                type="button"
                className="lt-btn primary"
                onClick={createDraftFruit}
                disabled={
                  fruitType === 'text'
                    ? !fruitText.trim()
                    : fruitType === 'photo'
                      ? !fruitFile
                      : audioMode === 'record'
                        ? !audioDataUrl || audioStatus === 'recording'
                        : !fruitFile
                }
              >
                鐢熸垚 AI 鑽夌
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {draftModal ? (
        <div className="lt-modalOverlay" onClick={() => setDraftModal(null)} role="dialog" aria-modal="true">
          <div className="lt-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hd">
              <div className="title">AI 璁板繂鎬荤粨鍗＄墖锛堣崏绋匡級</div>
              <button type="button" className="lt-btn" onClick={() => setDraftModal(null)}>
                鍏抽棴
              </button>
            </div>
            <div className="bd">
              <div className="lt-field">
                <div className="lt-label">鑽夌鏂囨锛堣闅忔剰鏀规垚鏇村儚浣犵殑璇皵锛?/div>
                <textarea className="lt-textarea" value={draftText} onChange={(e) => setDraftText(e.target.value)} />
              </div>
              <div className="lt-field">
                <div className="lt-label">鎯呯华鑹茶皟锛堝喎涓庢殩閮借缇庯級</div>
                <div className="lt-tagRow">
                  <button
                    type="button"
                    className={`lt-tag ${draftEmotion === 'warm' ? 'selected' : ''}`}
                    onClick={() => setDraftEmotion('warm')}
                  >
                    <span className="lt-fruitDot warm" /> 鏆栬壊锛氱編濂界殑鍥炲繂
                  </button>
                  <button
                    type="button"
                    className={`lt-tag ${draftEmotion === 'cool' ? 'selected' : ''}`}
                    onClick={() => setDraftEmotion('cool')}
                  >
                    <span className="lt-fruitDot cool" /> 鍐疯壊锛氭矇闈欑殑鍥炲繂
                  </button>
                </div>
              </div>
              <div className="lt-label">
                浣犵‘璁や箣鍓嶏紝瀹冧笉浼氫笂鏋濓紝涔熶笉浼氭垚涓衡€滅粨璁衡€濄€傝繖閲屽彧鏄妸鍥炲繂鍏堣交杞绘斁鍦ㄦ墜蹇冮噷銆?              </div>
            </div>
            <div className="ft">
              <button type="button" className="lt-btn" onClick={discardDraftFruit}>
                鏀惧純杩欐灇鑽夌
              </button>
              <button type="button" className="lt-btn primary" onClick={confirmDraftFruit} disabled={!draftText.trim()}>
                纭鎸備笂鏋濆ご
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {detailModal ? (
        <div className="lt-modalOverlay" onClick={() => setDetailModal(null)} role="dialog" aria-modal="true">
          <div className="lt-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hd">
              <div className="title">鎱㈡參鍝佸懗杩欐灇鏋滃疄</div>
              <button type="button" className="lt-btn" onClick={() => setDetailModal(null)}>
                鍏抽棴
              </button>
            </div>
            <div className="bd">
              {(() => {
                const f = fruitById.get(detailModal.fruitId)
                if (!f) return <div className="lt-label">杩欐灇鏋滃疄涓嶈浜嗐€?/div>
                const b = branchById.get(f.branchId)
                const p = fruitEmotionPalette(f.emotion)
                return (
                  <div style={{ display: 'grid', gap: 12 }}>
                    <div className="lt-pill" style={{ background: `linear-gradient(180deg, ${p.aura}, rgba(251,247,239,0.78))` }}>
                      <span className={`lt-fruitDot ${f.emotion}`} />
                      <strong>{b?.name || '鏌愪汉'}</strong>
                      <span style={{ color: 'rgba(42,42,42,0.66)' }}>
                        {f.type === 'photo' ? '鐓х墖' : f.type === 'audio' ? '璇煶' : '鏂囧瓧'}
                      </span>
                      <span style={{ marginLeft: 'auto', color: 'rgba(42,42,42,0.66)', fontSize: 12 }}>
                        {new Date(f.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div
                      style={{
                        padding: 14,
                        borderRadius: 18,
                        border: '1px solid rgba(84,64,43,0.14)',
                        background: `radial-gradient(600px 200px at 20% 10%, ${p.aura2}, transparent 60%), rgba(251,247,239,0.78)`,
                        whiteSpace: 'pre-wrap',
                        lineHeight: '165%',
                      }}
                    >
                      {f.summary}
                    </div>
                    {f.type === 'photo' && detailMediaKind === 'photo' && detailMediaUrl ? (
                      <div
                        style={{
                          borderRadius: 18,
                          border: '1px solid rgba(84,64,43,0.14)',
                          background: `radial-gradient(600px 220px at 80% 20%, ${p.aura}, transparent 55%), rgba(251,247,239,0.74)`,
                          padding: 10,
                        }}
                      >
                        <img
                          src={detailMediaUrl}
                          alt="鍥炲繂鐓х墖"
                          style={{
                            width: '100%',
                            maxHeight: 380,
                            objectFit: 'cover',
                            borderRadius: 14,
                            display: 'block',
                          }}
                        />
                        <div className="lt-label" style={{ marginTop: 8 }}>
                          杩欏紶鐓х墖宸蹭繚瀛樺湪 IndexedDB锛堟洿鑰愮敤锛屼笉瀹规槗鐖嗗閲忥級銆?                        </div>
                      </div>
                    ) : f.type === 'photo' && f.content?.imageDataUrl ? (
                      <div
                        style={{
                          borderRadius: 18,
                          border: '1px solid rgba(84,64,43,0.14)',
                          background: `radial-gradient(600px 220px at 80% 20%, ${p.aura}, transparent 55%), rgba(251,247,239,0.74)`,
                          padding: 10,
                        }}
                      >
                        <img
                          src={f.content.imageDataUrl}
                          alt="鍥炲繂鐓х墖"
                          style={{
                            width: '100%',
                            maxHeight: 380,
                            objectFit: 'cover',
                            borderRadius: 14,
                            display: 'block',
                          }}
                        />
                        <div className="lt-label" style={{ marginTop: 8 }}>
                          杩欏紶鐓х墖鏄棫鐗堟湰鐨勬湰鍦板瓨鍌ㄦ牸寮忥紙dataURL锛夛紝鍚庣画浼氶€愭杩佺Щ鍒?IndexedDB銆?                        </div>
                      </div>
                    ) : null}
                    {f.type === 'audio' && detailMediaKind === 'audio' && detailMediaUrl ? (
                      <div
                        style={{
                          borderRadius: 18,
                          border: '1px solid rgba(84,64,43,0.14)',
                          background: `radial-gradient(600px 220px at 80% 20%, ${p.aura}, transparent 55%), rgba(251,247,239,0.74)`,
                          padding: 12,
                        }}
                      >
                        <audio controls src={detailMediaUrl} style={{ width: '100%' }}>
                          浣犵殑娴忚鍣ㄤ笉鏀寔闊抽鎾斁銆?                        </audio>
                        <div className="lt-label" style={{ marginTop: 8 }}>
                          杩欐澹伴煶宸蹭繚瀛樺湪 IndexedDB锛堟洿鑰愮敤锛屼笉瀹规槗鐖嗗閲忥級銆?                        </div>
                      </div>
                    ) : f.type === 'audio' && f.content?.audioDataUrl ? (
                      <div
                        style={{
                          borderRadius: 18,
                          border: '1px solid rgba(84,64,43,0.14)',
                          background: `radial-gradient(600px 220px at 80% 20%, ${p.aura}, transparent 55%), rgba(251,247,239,0.74)`,
                          padding: 12,
                        }}
                      >
                        <audio controls src={f.content.audioDataUrl} style={{ width: '100%' }}>
                          浣犵殑娴忚鍣ㄤ笉鏀寔闊抽鎾斁銆?                        </audio>
                        <div className="lt-label" style={{ marginTop: 8 }}>
                          杩欐澹伴煶鏄棫鐗堟湰鐨勬湰鍦板瓨鍌ㄦ牸寮忥紙dataURL锛夛紝鍚庣画浼氶€愭杩佺Щ鍒?IndexedDB銆?                        </div>
                      </div>
                    ) : null}
                    <div className="lt-label">
                      闊充箰锛歁VP 鍏堥鐣欏紑鍏充綅锛堝悗缁細鎺ュ叆鏋佽交鏌旂殑鍙€夌幆澧冮煶锛屽苟闅忔灉瀹炲喎鏆栨敼鍙樻皼鍥达級銆?                    </div>
                  </div>
                )
              })()}
            </div>
            <div className="ft">
              <button type="button" className="lt-btn" onClick={() => setDetailModal(null)}>
                鏀惰捣
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default App
