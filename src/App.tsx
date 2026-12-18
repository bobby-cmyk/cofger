import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import JSZip from 'jszip'
import {
  ArrowRight,
  Check,
  Plus,
  Star,
} from 'lucide-react'
import {
  initialData,
  type AppData,
  type Brew,
  type CoffeeBean,
  type EquipmentItem,
  type EquipmentProfile,
  type Recipe,
  type WaterProduct,
} from './model'
import './App.css'

type Section = 'coffee' | 'water' | 'recipes' | 'equipment'
type Modal = 'brew' | 'coffee' | 'water' | 'recipe' | 'equipment' | 'profile' | 'settings' | null
type EditTarget = { kind: 'coffee' | 'water' | 'recipe' | 'equipment' | 'profile' | 'brew'; id: string }
type EquipmentKind = 'Grinder' | 'Brew method' | 'Kettle' | 'Scale'
type SetupStepId = 'equipment' | 'profile' | 'recipes' | 'water' | 'bags'
const equipmentKinds: EquipmentKind[] = ['Grinder', 'Brew method', 'Kettle', 'Scale']
const equipmentExamples: Record<EquipmentKind, string> = {
  Grinder: 'e.g. Comandante C40',
  'Brew method': 'e.g. V60',
  Kettle: 'e.g. Hario Buono',
  Scale: 'e.g. Acaia Lunar',
}

type JournalUser = { id: string; email: string }
type AppStatus = 'loading' | 'signed-out' | 'error' | 'importing' | 'ready'

const STORAGE_KEY = 'cofger.v1'
const beanColors = ['clay', 'sage', 'ochre']

const wheelGroups = [
  { name: 'Floral', color: '#c69bd1', selectable: true, notes: [] },
  { name: 'Fruity', color: '#f5bc63', selectable: true, notes: ['Berry', 'Dried Fruit', 'Citrus Fruit'] },
  { name: 'Sour/Fermented', color: '#e98575', selectable: true, notes: ['Sour', 'Fermented'] },
  { name: 'Green/Vegetative', color: '#87a67c', selectable: true, notes: [] },
  { name: 'Other', color: '#7fa7ab', selectable: true, notes: ['Chemical', 'Musty/Earthy', 'Woody'] },
  { name: 'Roasted', color: '#b89270', selectable: true, notes: ['Cereal', 'Burnt', 'Tobacco'] },
  { name: 'Nutty/Cocoa', color: '#ab7e5b', selectable: true, notes: ['Nutty', 'Cocoa'] },
  { name: 'Spice', color: '#cb7655', selectable: true, notes: [] },
  { name: 'Sweet', color: '#df9b68', selectable: true, notes: ['Vanilla/Vanillin', 'Brown Sugar'] },
  { name: 'Main Tastes (2)', color: '#8497b2', selectable: false, notes: ['Salty', 'Sour', 'Sweet', 'Bitter', 'Umami'] },
]

function readData(): AppData {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (!saved) return initialData()
    const stored = JSON.parse(saved) as Partial<AppData> & { cafeTastings?: unknown }
    delete stored.cafeTastings
    const base = initialData()
    return {
      ...base,
      ...stored,
      recipes: (stored.recipes ?? base.recipes).map((recipe) => ({
        ...recipe,
        instructions: recipe.instructions ?? (recipe.description ? [recipe.description] : []),
      })),
      waters: (stored.waters ?? base.waters).map(({ id, name }) => ({ id, name })),
      equipment: (stored.equipment ?? base.equipment).map((item) => ({
        ...item,
        type: item.type === 'Brewer' ? 'Brew method' : item.type,
      })),
    }
  } catch (error) {
    console.error('Could not read saved coffee journal data.', error)
    return initialData()
  }
}

function hasLocalJournal(): boolean {
  return localStorage.getItem(STORAGE_KEY) !== null
}

function formatCurrency(value: number, currency: string) {
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(value)
}

function formatDate(value: string, options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) {
  return new Intl.DateTimeFormat(undefined, options).format(new Date(`${value.slice(0, 10)}T12:00:00`))
}

function dateInputValue() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function uid() {
  return crypto.randomUUID()
}

function tastingNoteLabel(note: string) {
  const separator = note.indexOf(': ')
  if (separator === -1) return note
  const category = note.slice(0, separator)
  const label = note.slice(separator + 2)
  return category === 'Main Tastes (2)' ? `${label} (main taste)` : label
}

function csvCell(value: unknown) {
  const text = value == null ? '' : Array.isArray(value) ? value.join('; ') : String(value)
  const safe = /^\s*[=+\-@]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

function createCsv(rows: Record<string, unknown>[], emptyHeaders: string[] = []) {
  const headers = rows.length ? Object.keys(rows[0]) : emptyHeaders
  return [headers.map(csvCell).join(','), ...rows.map((row) => headers.map((header) => csvCell(row[header])).join(','))].join('\r\n')
}

async function responseError(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json() as { error?: unknown }
    if (typeof body.error === 'string') return body.error
  } catch {
    // Keep the caller's fallback when the response is not JSON.
  }
  return fallback
}

async function getCurrentUser(): Promise<JournalUser | null> {
  const response = await fetch('/api/auth/me')
  if (response.status === 401) return null
  if (!response.ok) throw new Error(await responseError(response, 'Could not check your sign-in.'))
  const result = await response.json() as { user: JournalUser }
  return result.user
}

function NavItem({
  active,
  label,
  count,
  onClick,
}: {
  active: boolean
  label: string
  count?: string
  onClick: () => void
}) {
  return (
    <button className={`nav-item${active ? ' active' : ''}`} onClick={onClick} type="button">
      <span>{label}</span>
      {count && <span className="nav-count">{count}</span>}
    </button>
  )
}

function TastingWheel({
  selected,
  onChange,
}: {
  selected: string[]
  onChange: (notes: string[]) => void
}) {
  const toggle = (note: string) => {
    onChange(selected.includes(note) ? selected.filter((item) => item !== note) : [...selected, note])
  }

  return (
    <div className="wheel-groups">
      {wheelGroups.map((group) => (
        <div className="wheel-group" key={group.name}>
          <div className="wheel-category">
            {group.selectable ? (
              <button
                aria-pressed={selected.includes(group.name)}
                className={`note-chip wheel-category-choice${selected.includes(group.name) ? ' selected' : ''}`}
                onClick={() => toggle(group.name)}
                style={{ '--note-color': group.color } as React.CSSProperties}
                type="button"
              >
                {selected.includes(group.name) && <Check size={12} strokeWidth={2.5} />}
                {group.name}
              </button>
            ) : (
              <>
                <span className="wheel-dot" style={{ backgroundColor: group.color }} />
                {group.name}
              </>
            )}
          </div>
          {group.notes.length > 0 && <div className="wheel-notes">
            {group.notes.map((note) => {
              const value = `${group.name}: ${note}`
              return (
                <button
                  aria-pressed={selected.includes(value)}
                  className={`note-chip${selected.includes(value) ? ' selected' : ''}`}
                  key={note}
                  onClick={() => toggle(value)}
                  style={{ '--note-color': group.color } as React.CSSProperties}
                  type="button"
                >
                  {selected.includes(value) && <Check size={12} strokeWidth={2.5} />}
                  {note}
                </button>
              )
            })}
          </div>}
        </div>
      ))}
    </div>
  )
}

function JournalApp({
  initialJournal,
  onSignOut,
  syncWarning,
}: {
  initialJournal: AppData
  onSignOut: () => Promise<void>
  syncWarning: string
}) {
  const [data, setData] = useState<AppData>(initialJournal)
  const [activeSection, setActiveSection] = useState<Section>('coffee')
  const [modal, setModal] = useState<Modal>(null)
  const [editingRecord, setEditingRecord] = useState<EditTarget | null>(null)
  const [selectedBeanId, setSelectedBeanId] = useState<string | null>(null)
  const [viewBrewId, setViewBrewId] = useState<string | null>(null)
  const [selectedEquipmentKind, setSelectedEquipmentKind] = useState<EquipmentKind>('Grinder')
  const [brewNotes, setBrewNotes] = useState<string[]>([])
  const [brewRating, setBrewRating] = useState(0)
  const [toast, setToast] = useState('')
  const [brewDose, setBrewDose] = useState(15)
  const [brewWater, setBrewWater] = useState(250)
  const [saveError, setSaveError] = useState('')
  const [retrySave, setRetrySave] = useState(0)
  const [signOutError, setSignOutError] = useState('')
  const firstSave = useRef(true)
  const saveQueue = useRef<Promise<void>>(Promise.resolve())

  const saveJournal = useCallback((snapshot: AppData) => {
    const queuedSave = saveQueue.current.catch(() => undefined).then(async () => {
      const response = await fetch('/api/journal', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Could not save your journal.'))
    })
    saveQueue.current = queuedSave
    return queuedSave
  }, [])

  useEffect(() => {
    if (firstSave.current) {
      firstSave.current = false
      return
    }

    const timer = window.setTimeout(() => {
      void saveJournal(data).then(() => {
        setSaveError('')
      }).catch((error: unknown) => {
        setSaveError(error instanceof Error ? error.message : 'Could not save your journal.')
      })
    }, 500)

    return () => window.clearTimeout(timer)
  }, [data, retrySave, saveJournal])

  async function saveBeforeSignOut() {
    setSignOutError('')
    try {
      await saveJournal(data)
      setSaveError('')
      await onSignOut()
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : 'Could not save your journal before signing out.')
    }
  }

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    if (!modal) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setModal(null)
        setEditingRecord(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [modal])

  const beansById = useMemo(() => new Map(data.beans.map((bean) => [bean.id, bean])), [data.beans])
  const watersById = useMemo(() => new Map(data.waters.map((water) => [water.id, water])), [data.waters])
  const recipesById = useMemo(() => new Map(data.recipes.map((recipe) => [recipe.id, recipe])), [data.recipes])
  const profilesById = useMemo(() => new Map(data.profiles.map((profile) => [profile.id, profile])), [data.profiles])
  const equipmentById = useMemo(() => new Map(data.equipment.map((item) => [item.id, item])), [data.equipment])
  const editingBean = editingRecord?.kind === 'coffee' ? beansById.get(editingRecord.id) : undefined
  const editingWater = editingRecord?.kind === 'water' ? watersById.get(editingRecord.id) : undefined
  const editingRecipe = editingRecord?.kind === 'recipe' ? recipesById.get(editingRecord.id) : undefined
  const editingEquipment = editingRecord?.kind === 'equipment' ? equipmentById.get(editingRecord.id) : undefined
  const editingProfile = editingRecord?.kind === 'profile' ? profilesById.get(editingRecord.id) : undefined
  const editingBrew = editingRecord?.kind === 'brew'
    ? data.brews.find((brew) => brew.id === editingRecord.id)
    : undefined
  const brewMethodItems = data.equipment.filter((item) => item.type === 'Brew method')
  const missingEquipmentKinds = equipmentKinds.filter((kind) => !data.equipment.some((item) => item.type === kind))
  const setupSteps = [
    { id: 'equipment' as const, label: 'Gear', complete: missingEquipmentKinds.length === 0, detail: `${equipmentKinds.length - missingEquipmentKinds.length}/${equipmentKinds.length} types` },
    { id: 'profile' as const, label: 'Profile', complete: data.profiles.length > 0, detail: data.profiles.length ? `${data.profiles.length} saved` : 'Add one' },
    { id: 'recipes' as const, label: 'Recipes', complete: data.recipes.length > 0, detail: data.recipes.length ? `${data.recipes.length} saved` : 'Add one' },
    { id: 'water' as const, label: 'Water', complete: data.waters.length > 0, detail: data.waters.length ? `${data.waters.length} saved` : 'Add one' },
    { id: 'bags' as const, label: 'Coffee bags', complete: data.beans.length > 0, detail: data.beans.length ? `${data.beans.length} saved` : 'Add one' },
  ]
  const completedSetupSteps = setupSteps.filter((step) => step.complete).length

  const sortedBrews = useMemo(
    () => [...data.brews].sort((a, b) => b.brewedAt.localeCompare(a.brewedAt)),
    [data.brews],
  )
  const previousBrew = sortedBrews[0]
  const defaultBrew = editingBrew ?? previousBrew
  const defaultBrewDose = defaultBrew?.beansG > 0 ? defaultBrew.beansG : 15
  const defaultBrewWater = defaultBrew?.waterG > 0 ? defaultBrew.waterG : 250
  const defaultBrewTemperature = defaultBrew?.temperatureC ?? 93
  const defaultBrewDrawdownMinutes = defaultBrew?.drawdownSeconds
    ? Math.floor(defaultBrew.drawdownSeconds / 60)
    : ''
  const defaultBrewDrawdownSeconds = defaultBrew?.drawdownSeconds
    ? defaultBrew.drawdownSeconds % 60
    : ''
  const defaultBrewGrindSize = defaultBrew?.grindSize ?? ''
  const defaultWaterId = [editingBrew?.waterId, previousBrew?.waterId, data.lastUsedWaterId, data.waters[0]?.id]
    .find((id): id is string => Boolean(id && watersById.has(id))) ?? ''
  const defaultRecipeId = [editingBrew?.recipeId, previousBrew?.recipeId, data.lastUsedRecipeId, data.recipes[0]?.id]
    .find((id): id is string => Boolean(id && recipesById.has(id))) ?? ''
  const defaultProfileId = [editingBrew?.profileId, previousBrew?.profileId, data.lastUsedProfileId, data.profiles[0]?.id]
    .find((id): id is string => Boolean(id && profilesById.has(id))) ?? ''
  const defaultBeanId = editingBrew?.beanId
    ?? (data.lastUsedBeanId && beansById.has(data.lastUsedBeanId) ? data.lastUsedBeanId : data.beans[0]?.id)
  const selectedBean = selectedBeanId ? beansById.get(selectedBeanId) : undefined
  const selectedBeanBrews = selectedBean ? sortedBrews.filter((brew) => brew.beanId === selectedBean.id) : []
  const selectedBrew = viewBrewId ? data.brews.find((brew) => brew.id === viewBrewId) : undefined
  const changeSection = (section: Section) => {
    setActiveSection(section)
    setViewBrewId(null)
    if (section === 'coffee') setSelectedBeanId(null)
  }

  const openModal = (next: Modal, edit?: EditTarget) => {
    const brewToEdit = edit?.kind === 'brew' ? data.brews.find((brew) => brew.id === edit.id) : undefined
    const brewDefaults = brewToEdit ?? previousBrew
    setEditingRecord(edit ?? null)
    setBrewNotes(brewToEdit?.notes ?? [])
    setBrewRating(brewToEdit?.rating ?? 0)
    setBrewDose(next === 'brew' && brewDefaults?.beansG > 0 ? brewDefaults.beansG : 15)
    setBrewWater(next === 'brew' && brewDefaults?.waterG > 0 ? brewDefaults.waterG : 250)
    setModal(next)
  }

  const closeModal = () => {
    setModal(null)
    setEditingRecord(null)
  }

  const openEditModal = (record: EditTarget) => {
    if (record.kind === 'equipment') {
      const item = data.equipment.find((gear) => gear.id === record.id)
      const kind = item && equipmentKinds.find((equipmentKind) => equipmentKind === item.type)
      if (!kind) {
        setToast('This gear item is no longer available.')
        return
      }
      setSelectedEquipmentKind(kind)
    }
    openModal(record.kind, record)
  }

  const openEquipmentModal = (kind: EquipmentKind) => {
    setSelectedEquipmentKind(kind)
    openModal('equipment')
  }

  const openSetupStep = (step: SetupStepId) => {
    if (step === 'equipment') {
      changeSection('equipment')
      if (missingEquipmentKinds[0]) openEquipmentModal(missingEquipmentKinds[0])
      return
    }

    if (step === 'profile') {
      changeSection('equipment')
      if (missingEquipmentKinds[0]) openEquipmentModal(missingEquipmentKinds[0])
      else if (!data.profiles.length) openModal('profile')
      return
    }

    if (step === 'recipes') {
      if (!brewMethodItems.length) {
        changeSection('equipment')
        openEquipmentModal('Brew method')
      } else {
        changeSection('recipes')
        if (!data.recipes.length) openModal('recipe')
      }
      return
    }

    if (step === 'water') {
      changeSection('water')
      if (!data.waters.length) openModal('water')
      return
    }

    changeSection('coffee')
    if (!data.beans.length) openModal('coffee')
  }

  const pushToast = (message: string) => {
    setToast(message)
    closeModal()
  }

  const openBrewForm = (beanId?: string) => {
    const linkedBeanId = beanId ?? selectedBeanId
    if (!linkedBeanId || !data.beans.some((bean) => bean.id === linkedBeanId)) {
      setToast('Open a coffee bag before logging a brew.')
      setActiveSection('coffee')
      setSelectedBeanId(null)
      return
    }
    if (!data.waters.length || !data.recipes.length || !data.profiles.length) {
      pushToast('Add water, a recipe, and a gear profile before brewing.')
      if (!data.waters.length) setActiveSection('water')
      else if (!data.recipes.length) setActiveSection('recipes')
      else setActiveSection('equipment')
      return
    }
    setSelectedBeanId(linkedBeanId)
    openModal('brew')
  }

  const saveBean = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (editingRecord?.kind === 'coffee' && !editingBean) {
      setToast('This coffee bag is no longer available.')
      return
    }
    const weightG = Number(form.get('weightG'))
    const bean: CoffeeBean = {
      id: editingBean?.id ?? uid(),
      name: String(form.get('name')).trim(),
      roaster: String(form.get('roaster')).trim(),
      origin: String(form.get('origin') ?? '').trim(),
      process: String(form.get('process') ?? '').trim(),
      elevation: String(form.get('elevation') ?? '').trim(),
      varietals: String(form.get('varietals') ?? '').split(',').map((item) => item.trim()).filter(Boolean),
      notes: String(form.get('notes') ?? '').split(',').map((item) => item.trim()).filter(Boolean),
      farm: String(form.get('farm') ?? '').trim(),
      remarks: String(form.get('remarks') ?? '').trim(),
      price: Number(form.get('price')),
      weightG,
      remainingG: editingBean
        ? editingBean.finished ? 0 : Math.max(0, Math.min(weightG, editingBean.remainingG))
        : weightG,
      finished: Boolean(editingBean?.finished),
      roastLevel: String(form.get('roastLevel') ?? ''),
      storage: String(form.get('storage') ?? '').trim(),
      purchasedAt: String(form.get('purchasedAt') ?? dateInputValue()),
      color: editingBean?.color ?? beanColors[data.beans.length % beanColors.length],
    }
    setData((current) => ({
      ...current,
      beans: editingBean
        ? current.beans.map((currentBean) => currentBean.id === bean.id ? bean : currentBean)
        : [bean, ...current.beans],
    }))
    pushToast(editingBean ? 'Coffee bag updated' : 'Coffee added to your shelf')
  }

  const markBeanFinished = (beanId: string) => {
    setData((current) => ({
      ...current,
      beans: current.beans.map((bean) => bean.id === beanId
        ? { ...bean, remainingG: 0, finished: true }
        : bean),
    }))
    pushToast('Coffee bag marked finished')
  }

  const saveWater = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (editingRecord?.kind === 'water' && !editingWater) {
      setToast('This water entry is no longer available.')
      return
    }
    const water: WaterProduct = {
      id: editingWater?.id ?? uid(),
      name: String(form.get('name')).trim(),
    }
    setData((current) => ({
      ...current,
      waters: editingWater
        ? current.waters.map((currentWater) => currentWater.id === water.id ? water : currentWater)
        : [water, ...current.waters],
    }))
    pushToast(editingWater ? 'Water updated' : 'Water added to your pantry')
  }

  const saveRecipe = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (editingRecord?.kind === 'recipe' && !editingRecipe) {
      setToast('This recipe is no longer available.')
      return
    }
    const methodValue = String(form.get('method'))
    const selectedMethod = brewMethodItems.find((item) => item.id === methodValue || item.name === methodValue)
    if (!selectedMethod) {
      setToast(brewMethodItems.length
        ? 'Choose a saved brew method.'
        : 'Add a brew method in Gear before creating a recipe.')
      return
    }
    const recipe: Recipe = {
      id: editingRecipe?.id ?? uid(),
      name: String(form.get('name')).trim(),
      method: selectedMethod.name,
      description: String(form.get('description') ?? '').trim(),
      instructions: String(form.get('instructions') ?? '').split('\n').map((step) => step.trim()).filter(Boolean),
    }
    setData((current) => ({
      ...current,
      recipes: editingRecipe
        ? current.recipes.map((currentRecipe) => currentRecipe.id === recipe.id ? recipe : currentRecipe)
        : [recipe, ...current.recipes],
    }))
    pushToast(editingRecipe ? 'Recipe updated' : 'Recipe saved')
  }

  const saveEquipmentProfile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (editingRecord?.kind === 'profile' && !editingProfile) {
      setToast('This gear profile is no longer available.')
      return
    }
    const equipmentIds = equipmentKinds.map((type) => String(form.get(type) ?? ''))
    const selectedEquipment = equipmentIds.map((id) => data.equipment.find((item) => item.id === id))
    if (selectedEquipment.some((item, index) => !item || item.type !== equipmentKinds[index])) {
      setToast('Choose one saved item for each kind of gear.')
      return
    }
    const items = selectedEquipment.filter((item): item is EquipmentItem => Boolean(item))
    const profile: EquipmentProfile = {
      id: editingProfile?.id ?? uid(),
      name: String(form.get('name')).trim(),
      equipmentIds: items.map((item) => item.id),
    }
    setData((current) => ({
      ...current,
      profiles: editingProfile
        ? current.profiles.map((currentProfile) => currentProfile.id === profile.id ? profile : currentProfile)
        : [profile, ...current.profiles],
    }))
    pushToast(editingProfile ? 'Gear profile updated' : 'Gear profile created')
  }

  const saveEquipmentItem = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (editingRecord?.kind === 'equipment' && !editingEquipment) {
      setToast('This gear item is no longer available.')
      return
    }
    const item: EquipmentItem = {
      id: editingEquipment?.id ?? uid(),
      type: selectedEquipmentKind,
      name: String(form.get('name')).trim(),
      price: Number(form.get('price') || 0),
      purchasedAt: String(form.get('purchasedAt') || dateInputValue()),
    }
    setData((current) => ({
      ...current,
      equipment: editingEquipment
        ? current.equipment.map((currentItem) => currentItem.id === item.id ? item : currentItem)
        : [item, ...current.equipment],
    }))
    pushToast(editingEquipment ? `${selectedEquipmentKind} updated` : `${selectedEquipmentKind} added to your gear`)
  }
  const saveBrew = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (editingRecord?.kind === 'brew' && !editingBrew) {
      setToast('This brew is no longer available.')
      return
    }
    const grindSetting = String(form.get('grindSize') ?? '').trim()
    const brew: Brew = {
      id: editingBrew?.id ?? uid(),
      brewedAt: String(form.get('brewedAt')),
      beanId: String(form.get('beanId')),
      waterId: String(form.get('waterId')),
      recipeId: String(form.get('recipeId')),
      profileId: String(form.get('profileId')),
      beansG: Number(form.get('beansG')),
      waterG: Number(form.get('waterG')),
      temperatureC: Number(form.get('temperatureC') || 0),
      drawdownSeconds: Number(form.get('drawdownMinutes') || 0) * 60 + Number(form.get('drawdownSeconds') || 0),
      grindSize: grindSetting ? Number(grindSetting) : null,
      notes: brewNotes,
      comments: String(form.get('comments') ?? '').trim(),
      rating: Number(form.get('rating') || 0),
      nextSteps: String(form.get('nextSteps') ?? '').trim(),
    }
    setData((current) => {
      const beans = current.beans.map((bean) => {
        if (bean.finished) return bean
        let remainingG = bean.remainingG
        if (editingBrew?.beanId === bean.id) {
          remainingG = Math.min(bean.weightG, remainingG + editingBrew.beansG)
        }
        if (brew.beanId === bean.id) remainingG = Math.max(0, remainingG - brew.beansG)
        return remainingG === bean.remainingG ? bean : { ...bean, remainingG }
      })
      const brews = editingBrew
        ? current.brews.map((currentBrew) => currentBrew.id === brew.id ? brew : currentBrew)
        : [brew, ...current.brews]
      return {
        ...current,
        beans,
        brews,
        lastUsedRecipeId: brew.recipeId,
        lastUsedProfileId: brew.profileId,
        lastUsedBeanId: brew.beanId,
        lastUsedWaterId: brew.waterId,
      }
    })
    pushToast(editingBrew ? 'Brew updated' : 'Brew saved to your journal')
  }

  const exportData = async () => {
    try {
      const zip = new JSZip()
      const datasets: Record<string, { rows: Record<string, unknown>[]; headers: string[] }> = {
        'coffee-bags.csv': { rows: data.beans, headers: ['id', 'name', 'roaster', 'origin', 'process', 'elevation', 'varietals', 'notes', 'farm', 'remarks', 'price', 'weightG', 'remainingG', 'finished', 'roastLevel', 'storage', 'purchasedAt', 'color'] },
        'water.csv': { rows: data.waters, headers: ['id', 'name'] },
        'recipes.csv': { rows: data.recipes, headers: ['id', 'name', 'method', 'description', 'instructions'] },
        'gear.csv': { rows: data.equipment, headers: ['id', 'type', 'name', 'price', 'purchasedAt'] },
        'gear-profiles.csv': { rows: data.profiles.map(({ id, name, equipmentIds }) => ({ id, name, gearIds: equipmentIds })), headers: ['id', 'name', 'gearIds'] },
        'brews.csv': { rows: data.brews, headers: ['id', 'brewedAt', 'beanId', 'waterId', 'recipeId', 'profileId', 'beansG', 'waterG', 'temperatureC', 'drawdownSeconds', 'grindSize', 'notes', 'comments', 'rating', 'nextSteps'] },
        'profile.csv': { rows: [{ displayName: data.displayName, currency: data.currency }], headers: ['displayName', 'currency'] },
      }
      for (const [fileName, dataset] of Object.entries(datasets)) zip.file(fileName, createCsv(dataset.rows, dataset.headers))
      const blob = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'coffee-journal.zip'
      link.style.display = 'none'
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setToast('Your CSV export is ready')
    } catch (error) {
      console.error('Could not export coffee journal data.', error)
      setToast('Export failed. Please try again.')
    }
  }

  const updatePreferences = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    const currency = String(formData.get('currency'))
    const displayName = String(formData.get('displayName') ?? '').trim()
    const hasEntries = data.beans.length > 0 || data.equipment.some((item) => item.price != null)
    if (hasEntries && currency !== data.currency && !window.confirm('Existing prices will not be converted. Continue with the new display currency?')) return
    setData((current) => ({ ...current, currency, displayName }))
    pushToast('Preferences updated')
  }

  const deleteBrew = (id: string) => {
    const brew = data.brews.find((item) => item.id === id)
    if (!brew) {
      setToast('This brew is no longer available.')
      return
    }
    if (!window.confirm('Delete this brew from your journal?')) return
    setData((current) => ({
      ...current,
      beans: current.beans.map((bean) => bean.id === brew.beanId && !bean.finished
        ? { ...bean, remainingG: Math.min(bean.weightG, bean.remainingG + brew.beansG) }
        : bean),
      brews: current.brews.filter((currentBrew) => currentBrew.id !== id),
    }))
    setViewBrewId(null)
    setToast('Brew deleted')
  }

  const deleteBean = (id: string) => {
    const bean = beansById.get(id)
    if (!bean) {
      setToast('This coffee bag is no longer available.')
      return
    }
    const linkedBrews = data.brews.filter((brew) => brew.beanId === id).length
    if (linkedBrews) {
      setToast(`Delete its ${linkedBrews} brew${linkedBrews === 1 ? '' : 's'} before deleting this coffee bag.`)
      return
    }
    if (!window.confirm(`Delete "${bean.name}" from your coffee bags?`)) return
    setData((current) => ({
      ...current,
      beans: current.beans.filter((currentBean) => currentBean.id !== id),
      lastUsedBeanId: current.lastUsedBeanId === id ? '' : current.lastUsedBeanId,
    }))
    if (selectedBeanId === id) setSelectedBeanId(null)
    setToast('Coffee bag deleted')
  }

  const deleteWater = (id: string) => {
    const water = watersById.get(id)
    if (!water) {
      setToast('This water entry is no longer available.')
      return
    }
    const linkedBrews = data.brews.filter((brew) => brew.waterId === id).length
    if (linkedBrews) {
      setToast(`Delete its ${linkedBrews} brew${linkedBrews === 1 ? '' : 's'} before deleting this water entry.`)
      return
    }
    if (!window.confirm(`Delete "${water.name}"?`)) return
    setData((current) => ({
      ...current,
      waters: current.waters.filter((currentWater) => currentWater.id !== id),
      lastUsedWaterId: current.lastUsedWaterId === id ? '' : current.lastUsedWaterId,
    }))
    setToast('Water deleted')
  }

  const deleteRecipe = (id: string) => {
    const recipe = recipesById.get(id)
    if (!recipe) {
      setToast('This recipe is no longer available.')
      return
    }
    const linkedBrews = data.brews.filter((brew) => brew.recipeId === id).length
    if (linkedBrews) {
      setToast(`Delete its ${linkedBrews} brew${linkedBrews === 1 ? '' : 's'} before deleting this recipe.`)
      return
    }
    if (!window.confirm(`Delete "${recipe.name}"?`)) return
    setData((current) => ({
      ...current,
      recipes: current.recipes.filter((currentRecipe) => currentRecipe.id !== id),
      lastUsedRecipeId: current.lastUsedRecipeId === id ? '' : current.lastUsedRecipeId,
    }))
    setToast('Recipe deleted')
  }

  const deleteEquipmentItem = (id: string) => {
    const item = equipmentById.get(id)
    if (!item) {
      setToast('This gear item is no longer available.')
      return
    }
    const linkedProfiles = data.profiles.filter((profile) => profile.equipmentIds.includes(id)).length
    if (linkedProfiles) {
      setToast(`Remove this gear item from its ${linkedProfiles} profile${linkedProfiles === 1 ? '' : 's'} before deleting it.`)
      return
    }
    if (!window.confirm(`Delete "${item.name}" from your gear?`)) return
    setData((current) => ({
      ...current,
      equipment: current.equipment.filter((currentItem) => currentItem.id !== id),
    }))
    setToast('Gear item deleted')
  }

  const deleteProfile = (id: string) => {
    const profile = profilesById.get(id)
    if (!profile) {
      setToast('This gear profile is no longer available.')
      return
    }
    const linkedBrews = data.brews.filter((brew) => brew.profileId === id).length
    if (linkedBrews) {
      setToast(`Delete its ${linkedBrews} brew${linkedBrews === 1 ? '' : 's'} before deleting this gear profile.`)
      return
    }
    if (!window.confirm(`Delete the "${profile.name}" gear profile?`)) return
    setData((current) => ({
      ...current,
      profiles: current.profiles.filter((currentProfile) => currentProfile.id !== id),
      lastUsedProfileId: current.lastUsedProfileId === id ? '' : current.lastUsedProfileId,
    }))
    setToast('Gear profile deleted')
  }

  const openBeanDetails = (beanId: string) => {
    setSelectedBeanId(beanId)
    setActiveSection('coffee')
  }

  const openBrewDetails = (brewId: string) => {
    setViewBrewId(brewId)
  }

  const renderBrewRows = (items: Brew[]) => (
    items.map((brew) => {
      const bean = beansById.get(brew.beanId)
      const recipe = recipesById.get(brew.recipeId)
      return (
        <article className="brew-row" key={brew.id}>
          <button aria-label={`View ${formatDate(brew.brewedAt)} brew details`} className="brew-row-main" onClick={() => openBrewDetails(brew.id)} type="button">
            <span className="brew-date">{formatDate(brew.brewedAt, { month: 'short', day: '2-digit' })}</span>
            <span className="brew-info">
              <strong>{bean?.name ?? 'Unknown coffee'}</strong>
              <span>{bean?.roaster ?? 'Coffee'} · {recipe?.name ?? recipe?.method ?? 'Home brew'}</span>
            </span>
            <span className="brew-ratio">{brew.beansG} : {brew.waterG}</span>
            <span className="brew-tasting">
              {brew.notes.length ? brew.notes.slice(0, 2).map((note) => <span key={note}>{tastingNoteLabel(note)}</span>) : <span className="muted">No notes yet</span>}
            </span>
            <span className="brew-rating"><Star size={14} fill="currentColor" /> {brew.rating ? brew.rating.toFixed(1) : '—'}</span>
          </button>
          <div className="brew-row-actions">
            <button aria-label="Edit brew" className="record-action" onClick={() => openEditModal({ kind: 'brew', id: brew.id })} type="button">Edit</button>
            <button aria-label="Delete brew" className="icon-button row-delete" onClick={() => deleteBrew(brew.id)} type="button">×</button>
          </div>
        </article>
      )
    })
  )

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <nav className="primary-nav" aria-label="Main navigation">
          <NavItem active={activeSection === 'coffee'} label="Coffee bags" count={String(data.beans.length)} onClick={() => changeSection('coffee')} />
          <NavItem active={activeSection === 'water'} label="Water" count={String(data.waters.length)} onClick={() => changeSection('water')} />
          <NavItem active={activeSection === 'recipes'} label="Recipes" count={String(data.recipes.length)} onClick={() => changeSection('recipes')} />
          <NavItem active={activeSection === 'equipment'} label="Gear" count={String(data.equipment.length)} onClick={() => changeSection('equipment')} />
        </nav>

        <div className="sidebar-bottom">
          <button className="profile-button" onClick={() => openModal('settings')} type="button">
            Settings
          </button>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-brand">
            <strong className="topbar-brand-name">cofger</strong>
            <span className="topbar-greeting">{data.displayName.trim() ? `Hi, ${data.displayName.trim()}` : 'Hi'}</span>
          </div>
          <div className="topbar-actions">
            <button className="settings-button" onClick={() => openModal('settings')} type="button">Settings</button>
          </div>
        </header>

        {(syncWarning || saveError) && (
          <div className="storage-warning" role="alert">
            <span>{saveError || syncWarning}</span>
            {saveError && <button className="text-button" onClick={() => setRetrySave((attempt) => attempt + 1)} type="button">Retry save</button>}
          </div>
        )}

        {activeSection === 'coffee' && (
          <div className="page-content">
            {selectedBean ? (
              <>
                <button className="back-link" onClick={() => setSelectedBeanId(null)} type="button">Back</button>
                <section className="bean-detail-card">
                  <div className="bean-detail-hero">
                    <div className="bean-detail-summary">
                      <div className="bean-detail-summary-top">
                        <div>
                          <span className="coffee-badge">{selectedBean.roastLevel || '—'}</span>
                          <h1>{selectedBean.name}</h1>
                          <p>{selectedBean.roaster}</p>
                        </div>
                        <div className="bean-detail-actions">
                          {!selectedBean.finished && <button className="button button-outline" onClick={() => markBeanFinished(selectedBean.id)} type="button">Mark finished</button>}
                          <button className="button button-outline" onClick={() => openEditModal({ kind: 'coffee', id: selectedBean.id })} type="button">Edit</button>
                          <button className="button button-outline" onClick={() => deleteBean(selectedBean.id)} type="button">Delete</button>
                          <button className="button button-dark" onClick={() => openBrewForm(selectedBean.id)} type="button"><Plus size={16} /> Brew this bag</button>
                        </div>
                      </div>
                      <div className="bean-tasting-notes">{selectedBean.notes.length ? selectedBean.notes.map((note) => <span key={note}>{note}</span>) : <span className="muted">No notes</span>}</div>
                    </div>
                  </div>
                  <div className="bean-details-content">
                    <div className="bean-purchase-grid">
                      <DetailItem label="Price" value={formatCurrency(selectedBean.price, data.currency)} />
                      <DetailItem label="Bag weight" value={`${selectedBean.weightG} g`} />
                      <DetailItem label="Cost per gram" value={`${formatCurrency(selectedBean.price / selectedBean.weightG, data.currency)} / g`} />
                      <DetailItem label="Purchased" value={formatDate(selectedBean.purchasedAt, { month: 'short', day: 'numeric', year: 'numeric' })} />
                      <DetailItem label="Status" value={selectedBean.finished ? 'Finished' : `${selectedBean.remainingG} g remaining`} />
                    </div>
                    <div className="detail-heading"><div><div className="eyebrow">COFFEE DETAILS</div><h2>Origin & profile</h2></div></div>
                    <div className="bean-detail-grid">
                      <DetailItem label="Country / region" value={selectedBean.origin} />
                      <DetailItem label="Farm / producer" value={selectedBean.farm} />
                      <DetailItem label="Processing" value={selectedBean.process} />
                      <DetailItem label="Elevation" value={selectedBean.elevation ? `${selectedBean.elevation} masl` : ''} />
                      <DetailItem label="Varietals" value={selectedBean.varietals.join(', ')} />
                      <DetailItem label="Storage method" value={selectedBean.storage} />
                    </div>
                    {selectedBean.remarks && <div className="bean-remarks"><span>Notes</span><p>{selectedBean.remarks}</p></div>}
                  </div>
                </section>
                <section className="panel bag-brews-panel">
                  <div className="panel-heading recent-heading"><h2>{selectedBeanBrews.length} {selectedBeanBrews.length === 1 ? 'brew' : 'brews'}</h2><button className="button button-outline" onClick={() => openBrewForm(selectedBean.id)} type="button">Log brew</button></div>
                  {selectedBeanBrews.length ? <div className="brew-list">{renderBrewRows(selectedBeanBrews)}</div> : <EmptyState title="No brews yet" text="" />}
                </section>
              </>
            ) : (
              <>
                {completedSetupSteps < setupSteps.length && <section aria-labelledby="setup-progress-title" className="setup-progress">
                  <div className="setup-progress-heading">
                    <div>
                      <h2 id="setup-progress-title">Brew setup</h2>
                      <p>Add your gear, create a gear profile and recipe, save your water, then add a coffee bag. You’ll be ready to log your first brew.</p>
                    </div>
                    <strong>{completedSetupSteps}/{setupSteps.length}</strong>
                  </div>
                  <div
                    aria-label="Brew setup progress"
                    aria-valuemax={setupSteps.length}
                    aria-valuemin={0}
                    aria-valuenow={completedSetupSteps}
                    className="setup-progress-track"
                    role="progressbar"
                  >
                    <span style={{ width: `${(completedSetupSteps / setupSteps.length) * 100}%` }} />
                  </div>
                  <div className="setup-progress-steps">
                    {setupSteps.map((step) => (
                      <button
                        aria-label={`${step.label}: ${step.complete ? 'complete' : 'needs setup'}`}
                        className={`setup-progress-step${step.complete ? ' is-complete' : ''}`}
                        key={step.id}
                        onClick={() => openSetupStep(step.id)}
                        type="button"
                      >
                        <span aria-hidden="true" className="setup-progress-mark">{step.complete ? '✓' : '!'}</span>
                        <span className="setup-progress-label">{step.label}</span>
                        <small>{step.detail}</small>
                      </button>
                    ))}
                  </div>
                </section>}
                <PageTitle incomplete={!data.beans.length} title="Coffee bags" action={<button className="button button-dark" onClick={() => openModal('coffee')} type="button">Add bag</button>} />
                {data.beans.length ? <div className="coffee-grid">
                  {data.beans.map((bean) => <CoffeeCard bean={bean} currency={data.currency} key={bean.id} onOpen={() => openBeanDetails(bean.id)} brewCount={data.brews.filter((brew) => brew.beanId === bean.id).length} />)}
                  <button className="add-coffee-card" onClick={() => openModal('coffee')} type="button"><strong>+ Add bag</strong></button>
                </div> : <div className="panel empty-panel bag-empty-panel"><EmptyState title="No coffee bags" text="Add a bag to start." /><button className="button button-dark" onClick={() => openModal('coffee')} type="button">Add bag</button></div>}
              </>
            )}
          </div>
        )}

        {activeSection === 'water' && (
          <div className="page-content">
            <PageTitle incomplete={!data.waters.length} title="Water" action={<button className="button button-dark" onClick={() => openModal('water')} type="button">Add water</button>} />
            <section aria-label="Saved water" className="panel water-panel">
              <div className="water-list">
                {data.waters.map((water) => <div className="water-row" key={water.id}><strong>{water.name}</strong><div className="record-actions"><button className="record-action" onClick={() => openEditModal({ kind: 'water', id: water.id })} type="button">Edit</button><button className="record-action record-action-delete" onClick={() => deleteWater(water.id)} type="button">Delete</button></div></div>)}
                {!data.waters.length && <EmptyState title="No water saved" text="Add water to use in a brew." />}
              </div>
            </section>
          </div>
        )}

        {activeSection === 'recipes' && (
          <div className="page-content">
            <PageTitle incomplete={!data.recipes.length} title="Recipes" action={<button className="button button-dark" onClick={() => openModal('recipe')} type="button">Add recipe</button>} />
            <section className="recipe-grid">
              {data.recipes.map((recipe) => <RecipeCard isLastUsed={recipe.id === data.lastUsedRecipeId} key={recipe.id} onDelete={() => deleteRecipe(recipe.id)} onEdit={() => openEditModal({ kind: 'recipe', id: recipe.id })} recipe={recipe} />)}
              {!data.recipes.length && <div className="panel empty-panel"><EmptyState title="No recipes" text="Add a recipe before brewing." /><button className="button button-light" onClick={() => openModal('recipe')} type="button">Add recipe</button></div>}
            </section>
          </div>
        )}

        {activeSection === 'equipment' && (
          <div className="page-content">
            <PageTitle title="Gear" />
            <section className="gear-inventory-grid">
              {equipmentKinds.map((kind) => {
                const items = data.equipment.filter((item) => item.type === kind)
                return <div className="panel gear-kind-panel" key={kind}>
                  <div className="gear-kind-heading"><div><strong>{kind}{!items.length && <RequirementMark label={kind} />}</strong><small>{items.length}</small></div><button aria-label={`Add ${kind}`} className="round-link" onClick={() => openEquipmentModal(kind)} type="button">+</button></div>
                  {items.map((item) => <div className="gear-item-row" key={item.id}><div><strong>{item.name}</strong><small>{item.purchasedAt ? `Purchased ${formatDate(item.purchasedAt)}` : 'Purchase date not set'}</small></div><span className="gear-item-price">{item.price ? formatCurrency(item.price, data.currency) : '—'}</span><div className="record-actions"><button className="record-action" onClick={() => openEditModal({ kind: 'equipment', id: item.id })} type="button">Edit</button><button className="record-action record-action-delete" onClick={() => deleteEquipmentItem(item.id)} type="button">Delete</button></div></div>)}
                  {!items.length && <p className="gear-empty">None saved.</p>}
                </div>
              })}
            </section>
            <section className="panel profile-section">
              <div className="panel-heading"><h2>Gear profiles{!data.profiles.length && <RequirementMark label="Gear profile" />}</h2><button className="button button-outline" disabled={equipmentKinds.some((kind) => !data.equipment.some((item) => item.type === kind))} onClick={() => openModal('profile')} type="button">Create profile</button></div>
              {data.profiles.map((profile) => <div className="profile-card" key={profile.id}><div className="profile-card-heading"><strong>{profile.name}</strong>{profile.id === data.lastUsedProfileId && <span className="default-pill last-used-pill">Last used</span>}<div className="record-actions"><button className="record-action" onClick={() => openEditModal({ kind: 'profile', id: profile.id })} type="button">Edit</button><button className="record-action record-action-delete" onClick={() => deleteProfile(profile.id)} type="button">Delete</button></div></div><div className="gear-tags">{profile.equipmentIds.map((id) => equipmentById.get(id)).filter((item): item is EquipmentItem => Boolean(item)).map((item) => <span key={item.id}>{item.type}: {item.name}</span>)}</div></div>)}
              {!data.profiles.length && <EmptyState title="No profiles" text="Add one of each gear type to create a profile." />}
              {equipmentKinds.some((kind) => !data.equipment.some((item) => item.type === kind)) && <p className="profile-requirement">Add one grinder, brew method, kettle, and scale.</p>}
            </section>
          </div>
        )}

      </main>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        <NavItem active={activeSection === 'coffee'} label="Bags" onClick={() => changeSection('coffee')} />
        <NavItem active={activeSection === 'water'} label="Water" onClick={() => changeSection('water')} />
        <NavItem active={activeSection === 'recipes'} label="Recipes" onClick={() => changeSection('recipes')} />
        <NavItem active={activeSection === 'equipment'} label="Gear" onClick={() => changeSection('equipment')} />
      </nav>

      {selectedBrew && (
        <ModalShell title={`Brew · ${formatDate(selectedBrew.brewedAt, { month: 'short', day: 'numeric', year: 'numeric' })}`} onClose={() => setViewBrewId(null)}>
          <BrewDetails
            brew={selectedBrew}
            bean={beansById.get(selectedBrew.beanId)}
            equipment={equipmentById}
            profile={profilesById.get(selectedBrew.profileId)}
            recipe={recipesById.get(selectedBrew.recipeId)}
            water={watersById.get(selectedBrew.waterId)}
          />
        </ModalShell>
      )}

      {modal && (
        <ModalShell title={modalTitle(modal, selectedEquipmentKind, editingRecord !== null)} onClose={closeModal}>
          {modal === 'brew' && (
            <form className="form-grid brew-form" onSubmit={saveBrew}>
              <section aria-label="Usually prefilled brew settings" className="brew-form-section">
                <div className="brew-form-section-heading">
                  <h3>Setup</h3>
                  <p>Defaults from your previous brew. Adjust if needed.</p>
                </div>
                <div className="form-row two-col">
                  <Field label="Brew date"><input defaultValue={editingBrew?.brewedAt ?? dateInputValue()} name="brewedAt" required type="date" /></Field>
                  <Field label="Coffee bag">
                    {selectedBean && !editingBrew ? <><input name="beanId" type="hidden" value={selectedBean.id} /><div className="locked-choice">{selectedBean.name} · {selectedBean.roaster}</div></> : <select defaultValue={defaultBeanId} name="beanId" required>{data.beans.map((bean) => <option key={bean.id} value={bean.id}>{bean.name} — {bean.roaster}</option>)}</select>}
                  </Field>
                </div>
                <div className="form-row two-col">
                  <Field label="Water"><select defaultValue={defaultWaterId} name="waterId" required>{data.waters.map((water) => <option key={water.id} value={water.id}>{water.name}</option>)}</select></Field>
                  <Field label="Recipe"><select defaultValue={defaultRecipeId} name="recipeId" required>{data.recipes.map((recipe) => <option key={recipe.id} value={recipe.id}>{recipe.name} · {recipe.method}</option>)}</select></Field>
                </div>
                <Field label="Gear profile"><select defaultValue={defaultProfileId} name="profileId" required>{data.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></Field>
                <div className="form-row two-col">
                  <Field label="Coffee dose" unit="g"><input defaultValue={defaultBrewDose} min="0.1" name="beansG" onChange={(event) => setBrewDose(Number(event.target.value))} required step="0.1" type="number" /></Field>
                  <Field label="Water" unit="g"><input defaultValue={defaultBrewWater} min="1" name="waterG" onChange={(event) => setBrewWater(Number(event.target.value))} required step="1" type="number" /></Field>
                </div>
                <div className="ratio-preview"><span>BREW RATIO</span><strong>1 : {brewDose > 0 ? (brewWater / brewDose).toFixed(1) : '—'}</strong><small>Water to coffee</small></div>
                <div className="form-row two-col">
                  <Field label="Water temperature" unit="°C"><input defaultValue={defaultBrewTemperature} min="0" max="100" name="temperatureC" step="0.5" type="number" /></Field>
                  <div className="field">
                    <span className="field-label">Drawdown</span>
                    <div className="drawdown-fields">
                      <label className="drawdown-input">
                        <input aria-label="Drawdown minutes" defaultValue={defaultBrewDrawdownMinutes} min="0" name="drawdownMinutes" step="1" type="number" />
                        <span aria-hidden="true">min</span>
                      </label>
                      <label className="drawdown-input">
                        <input aria-label="Drawdown seconds" defaultValue={defaultBrewDrawdownSeconds} max="59" min="0" name="drawdownSeconds" step="1" type="number" />
                        <span aria-hidden="true">sec</span>
                      </label>
                    </div>
                  </div>
                </div>
                <Field label="Grind setting"><input defaultValue={defaultBrewGrindSize} min="0" name="grindSize" placeholder="e.g. 24" step="any" type="number" /></Field>
              </section>
              <section aria-label="Details for this brew" className="brew-form-section">
                <div className="brew-form-section-heading">
                  <h3>This brew</h3>
                  <p>Add the details that change from cup to cup.</p>
                </div>
                <div className="field"><label className="field-label">SCA descriptors <span className="field-hint">Choose all that apply</span></label><TastingWheel onChange={setBrewNotes} selected={brewNotes} /></div>
                <Field label="Notes"><textarea defaultValue={editingBrew?.comments ?? ''} name="comments" placeholder="What stood out in this cup?" rows={2} /></Field>
                <div className="form-row two-col">
                  <fieldset className="rating-field">
                    <legend className="field-label">Rating</legend>
                    <div className="rating-stars">
                      {[1, 2, 3, 4, 5].map((rating) => (
                        <label className={`rating-star${rating <= brewRating ? ' is-selected' : ''}`} key={rating}>
                          <input
                            aria-label={`${rating} star${rating === 1 ? '' : 's'}`}
                            checked={brewRating === rating}
                            name="rating"
                            onChange={() => setBrewRating(rating)}
                            type="radio"
                            value={rating}
                          />
                          <Star aria-hidden="true" fill={rating <= brewRating ? 'currentColor' : 'none'} size={21} />
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <Field label="Next time, I’ll..."><input defaultValue={editingBrew?.nextSteps ?? ''} name="nextSteps" placeholder="Try a finer grind..." /></Field>
                </div>
              </section>
              <FormActions onCancel={closeModal} submitLabel={editingBrew ? 'Save changes' : 'Save brew'} />
            </form>
          )}

          {modal === 'coffee' && (
            <form className="form-grid" onSubmit={saveBean}>
              <div className="form-row two-col"><Field label="Coffee name"><input autoFocus defaultValue={editingBean?.name ?? ''} name="name" placeholder="e.g. La Esperanza" required /></Field><Field label="Roaster"><input defaultValue={editingBean?.roaster ?? ''} name="roaster" placeholder="e.g. September Coffee" required /></Field></div>
              <Field label="Country / region"><input defaultValue={editingBean?.origin ?? ''} name="origin" placeholder="Colombia · Huila · Pitalito" /></Field>
              <div className="form-row two-col"><Field label="Price" unit={data.currency}><input defaultValue={editingBean?.price ?? ''} min="0" name="price" placeholder="24.00" required step="0.01" type="number" /></Field><Field label="Bag weight" unit="g"><input defaultValue={editingBean?.weightG ?? ''} min="1" name="weightG" placeholder="250" required type="number" /></Field></div>
              <Field label="Tasting notes" hint="Separate with commas"><input defaultValue={editingBean?.notes.join(', ') ?? ''} name="notes" placeholder="Peach, jasmine, honey" /></Field>
              <div className="form-row two-col"><Field label="Processing"><input defaultValue={editingBean?.process ?? ''} name="process" placeholder="Washed" /></Field><Field label="Elevation" unit="masl"><input defaultValue={editingBean?.elevation ?? ''} name="elevation" placeholder="1,700–1,900" /></Field></div>
              <div className="form-row two-col"><Field label="Farm"><input defaultValue={editingBean?.farm ?? ''} name="farm" placeholder="Farm or producer" /></Field><Field label="Varietals" hint="Separate with commas"><input defaultValue={editingBean?.varietals.join(', ') ?? ''} name="varietals" placeholder="Caturra, Bourbon" /></Field></div>
              <div className="form-row two-col"><Field label="Roast level"><select defaultValue={editingBean?.roastLevel ?? ''} name="roastLevel"><option value="">Choose roast</option><option>Light</option><option>Light-medium</option><option>Medium</option><option>Medium-dark</option><option>Dark</option></select></Field><Field label="Purchased on"><input defaultValue={editingBean?.purchasedAt ?? dateInputValue()} name="purchasedAt" type="date" /></Field></div>
              <Field label="Storage method"><input defaultValue={editingBean?.storage ?? ''} name="storage" placeholder="Airtight canister, freezer..." /></Field>
              <Field label="Additional remarks"><textarea defaultValue={editingBean?.remarks ?? ''} name="remarks" placeholder="Anything else to remember about this bag?" rows={2} /></Field>
              <FormActions onCancel={closeModal} submitLabel={editingBean ? 'Save changes' : 'Add to shelf'} />
            </form>
          )}

          {modal === 'water' && (
            <form className="form-grid" onSubmit={saveWater}>
              <Field label="Water name / kind"><input autoFocus defaultValue={editingWater?.name ?? ''} name="name" placeholder="e.g. Filtered tap water" required /></Field>
              <FormActions onCancel={closeModal} submitLabel={editingWater ? 'Save changes' : 'Add water'} />
            </form>
          )}

          {modal === 'recipe' && (
            <form className="form-grid" onSubmit={saveRecipe}>
              <Field label="Recipe name"><input autoFocus defaultValue={editingRecipe?.name ?? ''} name="name" placeholder="My morning pour over" required /></Field>
              {brewMethodItems.length
                ? <Field label="Brew method"><select defaultValue={brewMethodItems.find((item) => item.name === editingRecipe?.method)?.id ?? ''} name="method" required><option disabled value="">Choose a saved brew method</option>{brewMethodItems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
                : <p className="form-hint">Add a brew method in Gear before creating a recipe.</p>}
              <Field label="Description"><textarea defaultValue={editingRecipe?.description ?? ''} name="description" placeholder="A short note about this recipe..." rows={2} /></Field>
              <Field label="Brew steps / commands" hint="One step per line"><textarea defaultValue={editingRecipe?.instructions.join('\n') ?? ''} name="instructions" placeholder={'Rinse filter and preheat brewer\nBloom with 45 g water for 30 seconds\nPour to 250 g in slow circles'} rows={5} /></Field>
              <FormActions onCancel={closeModal} submitLabel={editingRecipe ? 'Save changes' : 'Save recipe'} />
            </form>
          )}

          {modal === 'equipment' && (
            <form className="form-grid" onSubmit={saveEquipmentItem}>
              <Field label={`${selectedEquipmentKind} name`}><input autoFocus defaultValue={editingEquipment?.name ?? ''} name="name" placeholder={equipmentExamples[selectedEquipmentKind]} required /></Field>
              <div className="form-row two-col"><Field label="Purchase price" unit={data.currency}><input defaultValue={editingEquipment?.price ?? ''} min="0" name="price" placeholder="0.00" step="0.01" type="number" /></Field><Field label="Purchased on"><input defaultValue={editingEquipment?.purchasedAt ?? dateInputValue()} name="purchasedAt" type="date" /></Field></div>
              <p className="form-hint">Gear profiles are built from your saved items.</p>
              <FormActions onCancel={closeModal} submitLabel={editingEquipment ? 'Save changes' : `Add ${selectedEquipmentKind.toLowerCase()}`} />
            </form>
          )}

          {modal === 'profile' && (
            <form className="form-grid" onSubmit={saveEquipmentProfile}>
              <Field label="Profile name"><input autoFocus defaultValue={editingProfile?.name ?? ''} name="name" placeholder="Everyday pour over" required /></Field>
              {equipmentKinds.map((kind) => <Field key={kind} label={kind}><select defaultValue={editingProfile?.equipmentIds.find((id) => data.equipment.some((item) => item.id === id && item.type === kind)) ?? ''} name={kind} required><option disabled value="">Choose your {kind.toLowerCase()}</option>{data.equipment.filter((item) => item.type === kind).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>)}
              <p className="form-hint">A profile needs one saved grinder, brew method, kettle, and scale.</p>
              <FormActions onCancel={closeModal} submitLabel={editingProfile ? 'Save changes' : 'Save profile'} />
            </form>
          )}

          {modal === 'settings' && (
            <form className="form-grid" onSubmit={updatePreferences}>
              <Field label="Display name"><input autoComplete="nickname" defaultValue={data.displayName} maxLength={40} name="displayName" placeholder="How should we greet you?" /></Field>
              <Field label="Journal currency"><select defaultValue={data.currency} name="currency">{['USD', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'SGD', 'JPY', 'HKD'].map((currency) => <option key={currency}>{currency}</option>)}</select></Field>
              <p className="form-hint">Changing currency won’t convert existing values.</p>
              <FormActions onCancel={closeModal} submitLabel="Save preferences" />
              <section aria-labelledby="settings-export-title" className="settings-export">
                <h3 id="settings-export-title">Export journal</h3>
                <p>Downloads a ZIP with CSVs for coffee bags, water, recipes, gear, gear profiles, brews, and your profile (display name and currency).</p>
                <button className="button button-outline settings-export-button" onClick={() => void exportData()} type="button">Download CSV export</button>
              </section>
              {signOutError && <p className="form-error" role="alert">{signOutError}</p>}
              <button
                className="button button-outline"
                onClick={() => {
                  void saveBeforeSignOut()
                }}
                type="button"
              >
                Sign out
              </button>
            </form>
          )}
        </ModalShell>
      )}
      {toast && <div className="toast" role="status"><Check size={16} /> {toast}</div>}
    </div>
  )
}

function CoffeeCard({
  bean,
  currency,
  brewCount,
  onOpen,
}: {
  bean: CoffeeBean
  currency: string
  brewCount: number
  onOpen: () => void
}) {
  const percent = Math.max(0, Math.min(100, Math.round((bean.remainingG / bean.weightG) * 100)))
  return (
    <article
      aria-label={`Open ${bean.name}, ${brewCount} brews`}
      className={`coffee-card coffee-${bean.color}`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen()
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="coffee-card-top"><span className="coffee-badge">{bean.roastLevel || '—'}</span><span className="bag-brew-count">{brewCount} {brewCount === 1 ? 'brew' : 'brews'}</span></div>
      <div className="coffee-card-copy"><span className="coffee-roaster">{bean.roaster}</span><h3>{bean.name}</h3><p>{bean.origin || '—'}</p><div className="tasting-preview">{bean.notes.slice(0, 3).map((note) => <span key={note}>{note}</span>)}</div></div>
      <div className="coffee-card-bottom"><div><span>{formatCurrency(bean.price, currency)} <small>· {bean.weightG}g</small></span><small>{formatCurrency(bean.price / bean.weightG, currency)} / g</small></div><span className="remaining-tag">{bean.finished ? 'Finished' : `${bean.remainingG}g left`}</span></div>
      <div className="bean-progress"><span style={{ width: `${percent}%` }} /></div>
    </article>
  )
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return <div className="bean-detail-item"><span>{label}</span><strong>{value || 'Not recorded'}</strong></div>
}

function RecipeCard({
  recipe,
  isLastUsed,
  onEdit,
  onDelete,
}: {
  recipe: Recipe
  isLastUsed: boolean
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <article className="panel recipe-card">
      <div className="recipe-card-top">{isLastUsed && <span className="default-pill">Last used</span>}</div>
      <span className="eyebrow">{recipe.method}</span>
      <h2>{recipe.name}</h2>
      {recipe.description && <p className="recipe-description">{recipe.description}</p>}
      <div className="recipe-instructions">
        <strong>Steps</strong>
        {recipe.instructions.length ? <ol>{recipe.instructions.map((step, index) => <li key={`${recipe.id}-${index}`}>{step}</li>)}</ol> : <p className="muted">No brew steps added yet.</p>}
      </div>
      <div className="record-actions recipe-card-actions">
        <button className="record-action" onClick={onEdit} type="button">Edit</button>
        <button className="record-action record-action-delete" onClick={onDelete} type="button">Delete</button>
      </div>
    </article>
  )
}

function BrewDetails({
  brew,
  bean,
  recipe,
  profile,
  equipment,
  water,
}: {
  brew: Brew
  bean?: CoffeeBean
  recipe?: Recipe
  profile?: EquipmentProfile
  equipment: Map<string, EquipmentItem>
  water?: WaterProduct
}) {
  const gear = profile?.equipmentIds.map((id) => equipment.get(id)).filter((item): item is EquipmentItem => Boolean(item)) ?? []
  return (
    <div className="brew-detail">
      <div className="brew-detail-rating">{brew.rating ? <><Star size={16} fill="currentColor" /> {brew.rating} / 5</> : 'Not rated'}</div>
      <section className="brew-detail-section">
        <div className="eyebrow">THE RECIPE</div>
        <h3>{recipe?.name ?? 'Recipe unavailable'}</h3>
        <p>{recipe?.method ?? 'Brew method not recorded'}{recipe?.description ? ` · ${recipe.description}` : ''}</p>
        {recipe?.instructions.length ? <ol className="command-list">{recipe.instructions.map((step, index) => <li key={`${brew.id}-step-${index}`}><span>{String(index + 1).padStart(2, '0')}</span>{step}</li>)}</ol> : <p className="muted">No steps saved.</p>}
      </section>
      <section className="brew-detail-section">
        <div className="eyebrow">BREW PARAMETERS</div>
        <div className="brew-parameter-grid">
          <DetailItem label="Coffee dose" value={`${brew.beansG} g`} />
          <DetailItem label="Water" value={`${brew.waterG} g`} />
          <DetailItem label="Ratio" value={`1 : ${brew.beansG ? (brew.waterG / brew.beansG).toFixed(1) : '—'}`} />
          <DetailItem label="Temperature" value={brew.temperatureC ? `${brew.temperatureC} °C` : ''} />
          <DetailItem label="Drawdown" value={brew.drawdownSeconds ? `${Math.floor(brew.drawdownSeconds / 60)}:${String(brew.drawdownSeconds % 60).padStart(2, '0')}` : ''} />
          <DetailItem label="Grind setting" value={brew.grindSize === null ? '' : String(brew.grindSize)} />
          <DetailItem label="Water used" value={water?.name ?? ''} />
          <DetailItem label="Coffee bag" value={bean ? `${bean.name} · ${bean.roaster}` : ''} />
        </div>
      </section>
      <section className="brew-detail-section">
        <div className="eyebrow">GEAR PROFILE</div>
        <h3>{profile?.name ?? 'Profile unavailable'}</h3>
        <div className="gear-tags">{gear.map((item) => <span key={item.id}>{item.type}: {item.name}</span>)}</div>
      </section>
      <section className="brew-detail-section">
        <div className="eyebrow">IN THE CUP</div>
        <div className="bean-tasting-notes">{brew.notes.length ? brew.notes.map((note) => <span key={note}>{tastingNoteLabel(note)}</span>) : <span className="muted">No tasting notes saved.</span>}</div>
        {brew.comments && <p className="brew-comment">“{brew.comments}”</p>}
        {brew.nextSteps && <div className="next-step"><strong>Next time</strong><span>{brew.nextSteps}</span></div>}
      </section>
    </div>
  )
}

function PageTitle({ title, action, incomplete = false }: { title: string; action?: ReactNode; incomplete?: boolean }) {
  return <div className="page-title-row"><h1>{title}{incomplete && <RequirementMark label={title} />}</h1>{action}</div>
}

function RequirementMark({ label }: { label: string }) {
  return <span aria-label={`${label} required`} className="requirement-mark" role="img" title={`${label} required`}>!</span>
}

function EmptyState({ title, text }: { title: string; text?: string }) {
  return <div className="empty-state"><strong>{title}</strong>{text && <p>{text}</p>}</div>
}

function Field({ label, unit, hint, children }: { label: string; unit?: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span className="field-label">{label}{hint && <span className="field-hint">{hint}</span>}{unit && <span className="field-unit">{unit}</span>}</span>{children}</label>
}

function FormActions({ onCancel, submitLabel }: { onCancel: () => void; submitLabel: string }) {
  return <div className="form-actions"><button className="button button-light" onClick={onCancel} type="button">Cancel</button><button className="button button-dark" type="submit">{submitLabel} <ArrowRight size={15} /></button></div>
}

function ModalShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section aria-labelledby="modal-title" aria-modal="true" className="modal" role="dialog">
        <header className="modal-header"><h2 id="modal-title">{title}</h2><button aria-label="Close dialog" className="modal-close" onClick={onClose} type="button">×</button></header>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  )
}

function modalTitle(modal: Exclude<Modal, null>, equipmentKind: EquipmentKind, editing = false) {
  if (modal === 'equipment') return `${editing ? 'Edit' : 'Add'} ${equipmentKind.toLowerCase()}`
  if (editing) return ({
    brew: 'Edit brew',
    coffee: 'Edit coffee bag',
    water: 'Edit water',
    recipe: 'Edit recipe',
    profile: 'Edit gear profile',
    settings: 'Settings',
  })[modal]
  return ({ brew: 'Brew', coffee: 'Add coffee bag', water: 'Add water', recipe: 'Add recipe', profile: 'Gear profile', settings: 'Settings' })[modal]
}

function App() {
  const [loginToken, setLoginToken] = useState<string | null>(() => new URL(window.location.href).searchParams.get('token') || null)
  const [status, setStatus] = useState<AppStatus>(loginToken ? 'signed-out' : 'loading')
  const [user, setUser] = useState<JournalUser | null>(null)
  const [journal, setJournal] = useState<AppData | null>(null)
  const [localJournal, setLocalJournal] = useState<AppData | null>(null)
  const [email, setEmail] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [importWarning, setImportWarning] = useState('')
  const hasInitialLinkToken = useRef(loginToken !== null)

  const loadJournalFor = useCallback(async (nextUser: JournalUser) => {
    setStatus('loading')
    const response = await fetch('/api/journal')
    if (response.status === 401) {
      setUser(null)
      setStatus('signed-out')
      return
    }
    if (!response.ok) throw new Error(await responseError(response, 'Could not load your journal.'))

    const result = await response.json() as { data: AppData | null }
    setUser(nextUser)
    if (result.data) {
      setJournal(result.data)
      setLocalJournal(null)
      setImportWarning('')
      setStatus('ready')
      return
    }

    if (hasLocalJournal()) {
      setLocalJournal(readData())
      setStatus('importing')
      return
    }
    setJournal(initialData())
    setLocalJournal(null)
    setStatus('ready')
  }, [])

  const checkSession = useCallback(async () => {
    try {
      const currentUser = await getCurrentUser()
      if (!currentUser) {
        setUser(null)
        setStatus('signed-out')
        return
      }
      await loadJournalFor(currentUser)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not connect.')
      setStatus('error')
    }
  }, [loadJournalFor])

  useEffect(() => {
    if (!loginToken) return
    const url = new URL(window.location.href)
    if (!url.searchParams.has('token')) return
    url.searchParams.delete('token')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [loginToken])

  useEffect(() => {
    if (hasInitialLinkToken.current) return
    let cancelled = false
    getCurrentUser().then((currentUser) => {
      if (cancelled) return
      if (!currentUser) {
        setUser(null)
        setStatus('signed-out')
        return
      }
      return loadJournalFor(currentUser)
    }).catch((requestError: unknown) => {
      if (cancelled) return
      setError(requestError instanceof Error ? requestError.message : 'Could not connect.')
      setStatus('error')
    })
    return () => { cancelled = true }
  }, [loadJournalFor])

  async function requestLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/auth/request-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Could not send a sign-in link.'))
      const result = await response.json() as { message?: string; user?: JournalUser }
      if (result.user) {
        try {
          await loadJournalFor(result.user)
        } catch (requestError) {
          setError(requestError instanceof Error ? requestError.message : 'Could not load your journal.')
          setStatus('error')
        }
        return
      }
      setNotice(result.message ?? 'Check your email for a sign-in link.')
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not send a sign-in link.')
    } finally {
      setBusy(false)
    }
  }

  async function verifyLink() {
    if (!loginToken) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: loginToken }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'This sign-in link is invalid or has expired.'))
      const result = await response.json() as { user: JournalUser }
      setLoginToken(null)
      try {
        await loadJournalFor(result.user)
      } catch (requestError) {
        setError(requestError instanceof Error ? requestError.message : 'Could not load your journal.')
        setStatus('error')
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not verify this sign-in link.')
      setStatus('signed-out')
    } finally {
      setBusy(false)
    }
  }

  async function finishFirstJournal(nextJournal: AppData) {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/journal', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextJournal),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Could not save your journal.'))

      try {
        localStorage.removeItem(STORAGE_KEY)
      } catch {
        setImportWarning('Your journal was saved, but this browser could not clear its old local copy. Avoid sharing this browser profile.')
      }
      setJournal(nextJournal)
      setLocalJournal(null)
      setStatus('ready')
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not save your journal.')
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    const response = await fetch('/api/auth/logout', { method: 'POST' })
    if (!response.ok) throw new Error(await responseError(response, 'Could not sign out.'))
    setUser(null)
    setJournal(null)
    setLocalJournal(null)
    setImportWarning('')
    setStatus('signed-out')
  }

  if (status === 'loading') {
    return <AuthPage loading />
  }

  if (status === 'error') {
    return <AuthPage error={error} onRetry={() => { setError(''); setStatus('loading'); void checkSession() }} />
  }

  if (status === 'signed-out') {
    return (
      <AuthPage
        busy={busy}
        email={email}
        error={error}
        linkToken={loginToken}
        notice={notice}
        onClearLink={() => {
          setLoginToken(null)
          setError('')
          setNotice('')
        }}
        onEmailChange={setEmail}
        onRequestLink={requestLink}
        onVerify={() => void verifyLink()}
      />
    )
  }

  if (status === 'importing' && user && localJournal) {
    return (
      <ImportPage
        busy={busy}
        error={error}
        journal={localJournal}
        user={user}
        onImport={() => void finishFirstJournal(localJournal)}
        onStartFresh={() => void finishFirstJournal(initialData())}
      />
    )
  }

  if (status === 'ready' && user && journal) {
    return (
      <JournalApp
        key={user.id}
        initialJournal={journal}
        onSignOut={signOut}
        syncWarning={importWarning}
      />
    )
  }

  return <AuthPage error="Your journal could not be opened. Please try again." onRetry={() => { setError(''); setStatus('loading'); void checkSession() }} />
}

function AuthPage({
  loading = false,
  busy = false,
  email = '',
  linkToken,
  notice = '',
  error = '',
  onEmailChange,
  onRequestLink,
  onVerify,
  onClearLink,
  onRetry,
}: {
  loading?: boolean
  busy?: boolean
  email?: string
  linkToken?: string | null
  notice?: string
  error?: string
  onEmailChange?: (email: string) => void
  onRequestLink?: (event: FormEvent<HTMLFormElement>) => void
  onVerify?: () => void
  onClearLink?: () => void
  onRetry?: () => void
}) {
  return (
    <main className="auth-page">
      <section className="auth-card">
        {loading ? (
          <h1>Loading…</h1>
        ) : onRetry ? (
          <>
            <h1>Connection error</h1>
            <p className="auth-copy">{error}</p>
            <button className="button button-dark auth-submit" onClick={onRetry} type="button">Retry</button>
          </>
        ) : linkToken ? (
          <>
            <h1>Confirm sign in</h1>
            {error && <p className="auth-message error" role="alert">{error}</p>}
            <button className="button button-dark auth-submit" disabled={busy} onClick={onVerify} type="button">
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
            <button className="text-button auth-secondary" onClick={onClearLink} type="button">Use another email</button>
          </>
        ) : (
          <>
            <h1>Sign in</h1>
            <form className="auth-form" onSubmit={onRequestLink}>
              <label className="field">
                <span className="field-label">Email</span>
                <input autoComplete="email" autoFocus name="email" onChange={(event) => onEmailChange?.(event.target.value)} required type="email" value={email} />
              </label>
              {error && <p className="auth-message error" role="alert">{error}</p>}
              {notice && <p className="auth-message success" role="status">{notice}</p>}
              <button className="button button-dark auth-submit" disabled={busy} type="submit">
                {busy ? (import.meta.env.DEV ? 'Opening…' : 'Sending…') : (import.meta.env.DEV ? 'Open journal' : 'Send link')}
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  )
}

function ImportPage({
  busy,
  error,
  journal,
  user,
  onImport,
  onStartFresh,
}: {
  busy: boolean
  error: string
  journal: AppData
  user: JournalUser
  onImport: () => void
  onStartFresh: () => void
}) {
  return (
    <main className="auth-page">
      <section className="auth-card import-card">
        <h1>Local data</h1>
        <p className="auth-copy">Import into {user.email}?</p>
        <div className="import-summary">
          <span>{journal.beans.length} bags</span>
          <span>{journal.recipes.length} recipes</span>
          <span>{journal.brews.length} brews</span>
        </div>
        {error && <p className="auth-message error" role="alert">{error}</p>}
        <button className="button button-dark auth-submit" disabled={busy} onClick={onImport} type="button">
          {busy ? 'Saving…' : 'Import'}
        </button>
        <button className="button button-light auth-submit" disabled={busy} onClick={onStartFresh} type="button">
          Start empty · clear local data
        </button>
      </section>
    </main>
  )
}

export default App
