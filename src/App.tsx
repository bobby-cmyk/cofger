import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import JSZip from 'jszip'
import {
  ArrowRight,
  Check,
  Cog,
  Funnel,
  Scale,
  Settings,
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
  type TemperatureUnit,
  type WaterProduct,
} from './model'
import { coffeeOriginRegions } from './coffeeOrigins'
import './App.css'

type Section = 'coffee' | 'water' | 'recipes' | 'equipment'
type Modal = 'brew' | 'coffee' | 'water' | 'recipe' | 'equipment' | 'profile' | 'settings' | null
type EditTarget = { kind: 'coffee' | 'water' | 'recipe' | 'equipment' | 'profile' | 'brew'; id: string }
type DetailTarget = { kind: 'water' | 'recipe' | 'equipment' | 'profile'; id: string }
type EquipmentKind = 'Brew method' | 'Kettle' | 'Grinder' | 'Scale'
type SetupStepId = 'equipment' | 'profile' | 'recipes' | 'water' | 'bags'
const equipmentKinds: EquipmentKind[] = ['Brew method', 'Kettle', 'Grinder', 'Scale']
const equipmentLabels: Record<EquipmentKind, string> = {
  'Brew method': 'Brewers',
  Kettle: 'Kettles',
  Grinder: 'Grinders',
  Scale: 'Scales',
}
const equipmentIcons = {
  'Brew method': Funnel,
  Kettle: KettleIcon,
  Grinder: Cog,
  Scale,
}
const equipmentExamples: Record<EquipmentKind, string> = {
  'Brew method': 'e.g. V60',
  Kettle: 'e.g. Hario Buono',
  Grinder: 'e.g. Comandante C40',
  Scale: 'e.g. Acaia Lunar',
}
const FIELD_LIMITS = {
  text: 200,
  longText: 5_000,
  recipeInstructions: 12_000,
  tag: 100,
  tags: 50,
  coffeeBagPrice: 1_000_000,
  coffeeBagWeightG: 100_000,
  elevationMasl: 10_000,
  grindSize: 1_000,
  coffeeDoseG: 2_000,
  waterWeightG: 20_000,
  drawdownMinutes: 10_080,
  equipmentPrice: 10_000_000,
} as const

function formHasOverlongText(form: HTMLFormElement): boolean {
  return Array.from(form.elements).some((element) =>
    (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) &&
    element.maxLength >= 0 &&
    element.value.length > element.maxLength,
  )
}

function KettleIcon({ size }: { size: number }) {
  return (
    <svg aria-hidden="true" fill="none" height={size} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width={size}>
      <path d="M6 9h12v8a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V9Z" />
      <path d="M18 11h1.5a2.5 2.5 0 0 1 0 5H18M6 11H4a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h2M9 9V6h6v3M10 6V4h4v2" />
      <path d="m18 10 3-3-1-3-3 4" />
    </svg>
  )
}

type JournalUser = { id: string; email: string }
type AppStatus = 'loading' | 'signed-out' | 'error' | 'importing' | 'ready'

function getLatestBrew(brews: Brew[]) {
  return brews.reduce<Brew | undefined>(
    (latest, brew) => !latest || brew.brewedAt.localeCompare(latest.brewedAt) > 0 ? brew : latest,
    undefined,
  )
}

const STORAGE_KEY = 'cofger.v1'
const LOCAL_OWNER_KEY = 'cofger.v1.owner'
const beanColors = ['clay', 'sage', 'ochre']
const coffeeProcessingOptions = [
  'Washed',
  'Fully washed',
  'Natural',
  'Honey',
  'Pulped natural',
  'Wet hulled',
  'Semi-washed',
  'Anaerobic fermentation',
  'Carbonic maceration',
  'Lactic fermentation',
  'Double fermentation',
  'Co-fermentation',
  'Thermal shock',
  'Monsooned',
]
const coffeeVarietalSuggestions = [
  'Bourbon',
  'Catuai',
  'Caturra',
  'Castillo',
  'Catimor',
  'Chiroso',
  'Ethiopian landrace',
  'Gesha',
  'Java',
  'Laurina',
  'Maragogipe',
  'Mundo Novo',
  'Pacamara',
  'Pacas',
  'Parainema',
  'Pink Bourbon',
  'Ruiru 11',
  'SL28',
  'SL34',
  'Sudan Rume',
  'Typica',
  'Wush Wush',
]
const coffeeTastingNoteSuggestions = [
  'Almond',
  'Apple',
  'Apricot',
  'Bergamot',
  'Blackcurrant',
  'Blueberry',
  'Brown sugar',
  'Caramel',
  'Cherry',
  'Chocolate',
  'Citrus',
  'Cocoa',
  'Cranberry',
  'Dried fruit',
  'Floral',
  'Grape',
  'Hazelnut',
  'Honey',
  'Jasmine',
  'Lemon',
  'Lime',
  'Mango',
  'Maple syrup',
  'Orange',
  'Peach',
  'Pear',
  'Pineapple',
  'Plum',
  'Raspberry',
  'Rose',
  'Strawberry',
  'Tangerine',
  'Vanilla',
]
type StoredCoffeeBean = Omit<CoffeeBean, 'country' | 'region' | 'elevationMin' | 'elevationMax' | 'varietals'> & {
  country?: unknown
  region?: unknown
  origin?: unknown
  elevation?: unknown
  elevationMin?: unknown
  elevationMax?: unknown
  varietals?: unknown
}
type StoredRecipe = Omit<Recipe, 'instructions'> & { instructions?: string[] | string; method?: unknown }
type StoredAppData = Omit<Partial<AppData>, 'beans' | 'recipes'> & {
  beans?: StoredCoffeeBean[]
  recipes?: StoredRecipe[]
  displayName?: unknown
  cafeTastings?: unknown
}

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

function normalizeJournalData(stored: StoredAppData): AppData {
  const normalized = { ...stored }
  delete normalized.displayName
  delete normalized.cafeTastings
  const base = initialData()
  const storedBeans: StoredCoffeeBean[] = normalized.beans ?? base.beans
  const storedRecipes: StoredRecipe[] = normalized.recipes ?? base.recipes
  return {
    ...base,
    ...normalized,
    temperatureUnit: normalized.temperatureUnit === 'F' ? 'F' : 'C',
    beans: storedBeans.map((bean) => {
      const legacyOrigin = typeof bean.origin === 'string' ? bean.origin : ''
      const originParts = legacyOrigin.split(/\s*[·,/]\s*/).map((part) => part.trim()).filter(Boolean)
      const storedCountry = typeof bean.country === 'string' ? bean.country.trim() : ''
      const storedRegion = typeof bean.region === 'string' ? bean.region.trim() : ''
      const storedCountryParts = storedCountry
        ? storedRegion ? [storedCountry] : storedCountry.split(/\s*[·,/]\s*/).map((part) => part.trim()).filter(Boolean)
        : []
      const migratedOriginParts = originParts.length ? originParts : storedCountryParts
      const legacyElevations = typeof bean.elevation === 'string'
        ? bean.elevation.match(/\d[\d,]*/g)?.map((value) => Number(value.replaceAll(',', ''))).filter(Number.isFinite) ?? []
        : []
      const normalizedBean = { ...bean }
      delete normalizedBean.origin
      delete normalizedBean.elevation
      return {
        ...normalizedBean,
        country: storedCountry ? storedCountryParts[0] ?? storedCountry : originParts[0] ?? '',
        region: storedRegion || migratedOriginParts.slice(1).join(' · '),
        elevationMin: typeof bean.elevationMin === 'number' && Number.isFinite(bean.elevationMin)
          ? bean.elevationMin
          : legacyElevations[0],
        elevationMax: typeof bean.elevationMax === 'number' && Number.isFinite(bean.elevationMax)
          ? bean.elevationMax
          : legacyElevations[1] ?? (legacyElevations.length === 1 ? legacyElevations[0] : undefined),
        varietals: Array.isArray(bean.varietals)
          ? bean.varietals.filter((value): value is string => typeof value === 'string').map((value) => value.trim()).filter(Boolean)
          : typeof bean.varietals === 'string'
            ? bean.varietals.split(',').map((value) => value.trim()).filter(Boolean)
            : [],
      }
    }),
    recipes: storedRecipes.map((recipe) => {
      const normalizedRecipe = { ...recipe }
      delete normalizedRecipe.method
      const instructions = Array.isArray(recipe.instructions)
        ? recipe.instructions.filter((step): step is string => typeof step === 'string').join('\n')
        : typeof recipe.instructions === 'string'
          ? recipe.instructions
          : recipe.description ?? ''
      return {
        ...normalizedRecipe,
        instructions,
      }
    }),
    waters: (normalized.waters ?? base.waters).map((water) => ({ ...water })),
    equipment: (normalized.equipment ?? base.equipment).map((item) => ({
      ...item,
      type: item.type === 'Brewer' ? 'Brew method' : item.type,
    })),
  }
}

function readData(): AppData {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (!saved) return initialData()
    return normalizeJournalData(JSON.parse(saved) as StoredAppData)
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

function formatElevationRange(min?: number, max?: number) {
  if (min !== undefined && max !== undefined) {
    return min === max ? min.toLocaleString() : `${min.toLocaleString()}–${max.toLocaleString()}`
  }
  if (min !== undefined) return `≥ ${min.toLocaleString()}`
  if (max !== undefined) return `≤ ${max.toLocaleString()}`
  return ''
}

function formatDate(value: string, options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) {
  return new Intl.DateTimeFormat(undefined, options).format(new Date(`${value.slice(0, 10)}T12:00:00`))
}

function dateInputValue() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function equipmentItemLabel(type: string) {
  return type === 'Brew method' ? 'Brewer' : type
}

function celsiusToDisplay(value: number, unit: TemperatureUnit) {
  const converted = unit === 'F' ? value * 9 / 5 + 32 : value
  return unit === 'F' ? Math.round(converted) : Number(converted.toFixed(1))
}

function displayToCelsius(value: number, unit: TemperatureUnit) {
  return Number((unit === 'F' ? (value - 32) * 5 / 9 : value).toFixed(1))
}

function formatTemperature(value: number, unit: TemperatureUnit) {
  return `${celsiusToDisplay(value, unit)} °${unit}`
}

function recordAddedAt(existing?: { addedAt?: string }) {
  return existing ? existing.addedAt : dateInputValue()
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

function createCsv(rows: Record<string, unknown>[], columns: string[] = []) {
  const headers = columns.length ? columns : rows.length ? Object.keys(rows[0]) : []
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
  user,
  onSignOut,
  onDeleteAccount,
  syncWarning,
}: {
  initialJournal: AppData
  user: JournalUser
  onSignOut: () => Promise<void>
  onDeleteAccount: () => Promise<void>
  syncWarning: string
}) {
  const [data, setData] = useState<AppData>(() => ({
    ...initialData(),
    ...initialJournal,
    temperatureUnit: initialJournal.temperatureUnit === 'F' ? 'F' : 'C',
  }))
  const [activeSection, setActiveSection] = useState<Section>('coffee')
  const [modal, setModal] = useState<Modal>(null)
  const [editingRecord, setEditingRecord] = useState<EditTarget | null>(null)
  const [selectedBeanId, setSelectedBeanId] = useState<string | null>(null)
  const [viewBrewId, setViewBrewId] = useState<string | null>(null)
  const [viewRecord, setViewRecord] = useState<DetailTarget | null>(null)
  const [returnToBrewId, setReturnToBrewId] = useState<string | null>(null)
  const [selectedEquipmentKind, setSelectedEquipmentKind] = useState<EquipmentKind>('Grinder')
  const [brewNotes, setBrewNotes] = useState<string[]>([])
  const [brewRating, setBrewRating] = useState(0)
  const [toast, setToast] = useState('')
  const [brewDose, setBrewDose] = useState(15)
  const [brewWater, setBrewWater] = useState(250)
  const [saveError, setSaveError] = useState('')
  const [retrySave, setRetrySave] = useState(0)
  const [signOutError, setSignOutError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)
  const firstSave = useRef(true)
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  const pendingSaveTimer = useRef<number | null>(null)
  const manualBeanName = useRef(false)

  const latestData = useRef(data)
  const savesInFlight = useRef(0)

  useEffect(() => {
    latestData.current = data
  }, [data])

  const saveJournal = useCallback((snapshot: AppData, keepalive = false) => {
    savesInFlight.current += 1
    const queuedSave = saveQueue.current.catch(() => undefined).then(async () => {
      const body = JSON.stringify(snapshot)
      const init = { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }
      let response: Response
      try {
        response = await fetch('/api/journal', keepalive ? { ...init, keepalive: true } : init)
      } catch (error) {
        // keepalive requests are limited to 64 KB; retry as a normal request for larger journals.
        if (!keepalive) throw error
        response = await fetch('/api/journal', init)
      }
      if (!response.ok) throw new Error(await responseError(response, 'Could not save your journal.'))
    })
    const tracked = queuedSave.finally(() => {
      savesInFlight.current -= 1
    })
    saveQueue.current = tracked
    return tracked
  }, [])

  useEffect(() => {
    function flushPendingSave() {
      if (pendingSaveTimer.current === null) return
      window.clearTimeout(pendingSaveTimer.current)
      pendingSaveTimer.current = null
      void saveJournal(latestData.current, true).catch((error: unknown) => {
        setSaveError(error instanceof Error ? error.message : 'Could not save your journal.')
      })
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') flushPendingSave()
    }

    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (pendingSaveTimer.current !== null || savesInFlight.current > 0) event.preventDefault()
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', flushPendingSave)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', flushPendingSave)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [saveJournal])

  useEffect(() => {
    if (firstSave.current) {
      firstSave.current = false
      return
    }

    const timer = window.setTimeout(() => {
      pendingSaveTimer.current = null
      void saveJournal(data).then(() => {
        setSaveError('')
      }).catch((error: unknown) => {
        setSaveError(error instanceof Error ? error.message : 'Could not save your journal.')
      })
    }, 500)
    pendingSaveTimer.current = timer

    return () => {
      window.clearTimeout(timer)
      if (pendingSaveTimer.current === timer) pendingSaveTimer.current = null
    }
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

  async function deleteAccount() {
    const confirmed = window.confirm(
      `Permanently delete the account for ${user.email} and all journal data? This cannot be undone.`,
    )
    if (!confirmed) return

    setDeleteError('')
    setDeleteBusy(true)
    if (pendingSaveTimer.current !== null) {
      window.clearTimeout(pendingSaveTimer.current)
      pendingSaveTimer.current = null
    }

    try {
      await saveQueue.current.catch((error: unknown) => {
        console.error('A journal save failed before account deletion.', error)
      })
      await onDeleteAccount()
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Could not delete the account.')
      setDeleteBusy(false)
      setRetrySave((current) => current + 1)
    }
  }

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    if (!modal && !viewBrewId && !viewRecord) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setModal(null)
        setEditingRecord(null)
        setViewBrewId(null)
        setViewRecord(null)
        setReturnToBrewId(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [modal, viewBrewId, viewRecord])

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
  const defaultBrewTemperature = defaultBrew
    ? defaultBrew.temperatureC ? celsiusToDisplay(defaultBrew.temperatureC, data.temperatureUnit) : ''
    : celsiusToDisplay(93, data.temperatureUnit)
  const defaultBrewDrawdownMinutes = defaultBrew?.drawdownSeconds
    ? Math.floor(defaultBrew.drawdownSeconds / 60)
    : ''
  const defaultBrewDrawdownSeconds = defaultBrew?.drawdownSeconds
    ? defaultBrew.drawdownSeconds % 60
    : ''
  const defaultBrewGrindSize = defaultBrew?.grindSize ?? ''
  const defaultWaterId = [editingBrew?.waterId, previousBrew?.waterId, data.waters[0]?.id]
    .find((id): id is string => Boolean(id && watersById.has(id))) ?? ''
  const defaultRecipeId = [editingBrew?.recipeId, previousBrew?.recipeId, data.recipes[0]?.id]
    .find((id): id is string => Boolean(id && recipesById.has(id))) ?? ''
  const defaultProfileId = [editingBrew?.profileId, previousBrew?.profileId, data.profiles[0]?.id]
    .find((id): id is string => Boolean(id && profilesById.has(id))) ?? ''
  const brewableBeans = data.beans.filter((bean) => !bean.finished || bean.id === editingBrew?.beanId)
  const defaultBeanId = editingBrew?.beanId
    ?? [previousBrew?.beanId, brewableBeans[0]?.id]
      .find((id): id is string => Boolean(id && brewableBeans.some((bean) => bean.id === id)))
  const selectedBean = selectedBeanId ? beansById.get(selectedBeanId) : undefined
  const selectedBeanElevation = selectedBean ? formatElevationRange(selectedBean.elevationMin, selectedBean.elevationMax) : ''
  const selectedBeanBrews = selectedBean ? sortedBrews.filter((brew) => brew.beanId === selectedBean.id) : []
  const selectedBrew = viewBrewId ? data.brews.find((brew) => brew.id === viewBrewId) : undefined
  const viewedWater = viewRecord?.kind === 'water' ? watersById.get(viewRecord.id) : undefined
  const viewedRecipe = viewRecord?.kind === 'recipe' ? recipesById.get(viewRecord.id) : undefined
  const viewedEquipment = viewRecord?.kind === 'equipment' ? equipmentById.get(viewRecord.id) : undefined
  const viewedProfile = viewRecord?.kind === 'profile' ? profilesById.get(viewRecord.id) : undefined
  const changeSection = (section: Section) => {
    setActiveSection(section)
    setViewBrewId(null)
    setViewRecord(null)
    setReturnToBrewId(null)
    if (section === 'coffee') setSelectedBeanId(null)
  }

  const openModal = (next: Modal, edit?: EditTarget) => {
    const brewToEdit = edit?.kind === 'brew' ? data.brews.find((brew) => brew.id === edit.id) : undefined
    const brewDefaults = brewToEdit ?? previousBrew
    if (next === 'coffee') manualBeanName.current = false
    setViewBrewId(null)
    setViewRecord(null)
    setReturnToBrewId(null)
    setEditingRecord(edit ?? null)
    setBrewNotes(brewToEdit?.notes ?? [])
    setBrewRating(brewToEdit?.rating ?? 0)
    setBrewDose(next === 'brew' && brewDefaults?.beansG > 0 ? brewDefaults.beansG : 15)
    setBrewWater(next === 'brew' && brewDefaults?.waterG > 0 ? brewDefaults.waterG : 250)
    setModal(next)
  }

  const updateGeneratedBeanName = (form: HTMLFormElement) => {
    if (manualBeanName.current) return
    const formData = new FormData(form)
    const generatedName = ['country', 'region', 'farm', 'process']
      .map((field) => String(formData.get(field) ?? '').trim())
      .filter(Boolean)
      .join(' · ')
    const nameInput = form.elements.namedItem('name')
    if (nameInput instanceof HTMLInputElement) nameInput.value = generatedName.slice(0, FIELD_LIMITS.text)
  }

  const closeModal = () => {
    setModal(null)
    setEditingRecord(null)
  }

  const openRecordDetails = (record: DetailTarget) => {
    setViewBrewId(null)
    setViewRecord(record)
    setReturnToBrewId(null)
  }

  const openRelatedRecordFromBrew = (brewId: string, record: DetailTarget) => {
    setViewBrewId(null)
    setViewRecord(record)
    setReturnToBrewId(brewId)
  }

  const returnToBrew = () => {
    if (!returnToBrewId) return
    const brew = data.brews.find((currentBrew) => currentBrew.id === returnToBrewId)
    setViewRecord(null)
    setViewBrewId(brew?.id ?? null)
    setReturnToBrewId(null)
    if (!brew) setToast('This brew is no longer available.')
  }

  const closeRecordDetails = () => {
    setViewRecord(null)
    setReturnToBrewId(null)
  }

  const openEditModal = (record: EditTarget) => {
    setViewBrewId(null)
    setViewRecord(null)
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
      changeSection('recipes')
      if (!data.recipes.length) openModal('recipe')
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
    const linkedBean = data.beans.find((bean) => bean.id === linkedBeanId)
    if (!linkedBeanId || !linkedBean) {
      setToast('Open a coffee bag before logging a brew.')
      setActiveSection('coffee')
      setSelectedBeanId(null)
      return
    }
    if (linkedBean.finished) {
      setToast('Mark this coffee bag active before logging another brew.')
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
    if (formHasOverlongText(event.currentTarget)) {
      setToast('One or more fields exceed their character limit.')
      return
    }
    if (editingRecord?.kind === 'coffee' && !editingBean) {
      setToast('This coffee bag is no longer available.')
      return
    }
    const weightG = Number(form.get('weightG'))
    const elevationMinValue = String(form.get('elevationMin') ?? '').trim()
    const elevationMaxValue = String(form.get('elevationMax') ?? '').trim()
    const elevationMin = elevationMinValue ? Number(elevationMinValue) : undefined
    const elevationMax = elevationMaxValue ? Number(elevationMaxValue) : undefined
    if (elevationMin !== undefined && elevationMax !== undefined && elevationMin > elevationMax) {
      setToast('Elevation minimum must be less than or equal to maximum.')
      return
    }
    const varietalValues = [form.get('varietals'), form.get('varietalsEntry')]
      .flatMap((value) => String(value ?? '').split(','))
      .map((value) => value.trim())
      .filter(Boolean)
    const varietals = [...new Map(varietalValues.map((value) => [value.toLowerCase(), value])).values()]
    if (varietals.length > FIELD_LIMITS.tags || varietals.some((value) => value.length > FIELD_LIMITS.tag)) {
      setToast(`Use up to ${FIELD_LIMITS.tags} varietals, with no more than ${FIELD_LIMITS.tag} characters each.`)
      return
    }
    if (!varietals.length) {
      setToast('Add at least one varietal.')
      return
    }
    const noteValues = [form.get('notes'), form.get('notesEntry')]
      .flatMap((value) => String(value ?? '').split(','))
      .map((value) => value.trim())
      .filter(Boolean)
    const notes = [...new Map(noteValues.map((value) => [value.toLowerCase(), value])).values()]
    if (notes.length > FIELD_LIMITS.tags || notes.some((value) => value.length > FIELD_LIMITS.tag)) {
      setToast(`Use up to ${FIELD_LIMITS.tags} tasting notes, with no more than ${FIELD_LIMITS.tag} characters each.`)
      return
    }
    const bean: CoffeeBean = {
      id: editingBean?.id ?? uid(),
      name: String(form.get('name')).trim(),
      roaster: String(form.get('roaster')).trim(),
      country: String(form.get('country') ?? '').trim(),
      region: String(form.get('region') ?? '').trim(),
      process: String(form.get('process') ?? '').trim(),
      elevationMin,
      elevationMax,
      varietals,
      notes,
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
      addedAt: recordAddedAt(editingBean),
    }
    setData((current) => ({
      ...current,
      beans: editingBean
        ? current.beans.map((currentBean) => currentBean.id === bean.id ? bean : currentBean)
        : [bean, ...current.beans],
    }))
    pushToast(editingBean ? 'Coffee bag updated' : 'Coffee added to your shelf')
  }

  const toggleBeanFinished = (beanId: string) => {
    const bean = data.beans.find((currentBean) => currentBean.id === beanId)
    if (!bean) {
      setToast('This coffee bag is no longer available.')
      return
    }
    const finished = !bean.finished
    setData((current) => ({
      ...current,
      beans: current.beans.map((currentBean) => {
        if (currentBean.id !== beanId) return currentBean
        if (finished) return { ...currentBean, finished: true }
        const remainingG = currentBean.remainingG > 0
          ? currentBean.remainingG
          : Math.max(0, currentBean.weightG - current.brews.reduce((total, brew) => brew.beanId === beanId ? total + brew.beansG : total, 0))
        return { ...currentBean, finished: false, remainingG }
      }),
    }))
    setToast(finished ? 'Coffee bag marked finished' : 'Coffee bag marked active')
  }

  const saveWater = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (formHasOverlongText(event.currentTarget)) {
      setToast('One or more fields exceed their character limit.')
      return
    }
    if (editingRecord?.kind === 'water' && !editingWater) {
      setToast('This water entry is no longer available.')
      return
    }
    const water: WaterProduct = {
      id: editingWater?.id ?? uid(),
      name: String(form.get('name')).trim(),
      addedAt: recordAddedAt(editingWater),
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
    if (formHasOverlongText(event.currentTarget)) {
      setToast('One or more fields exceed their character limit.')
      return
    }
    if (editingRecord?.kind === 'recipe' && !editingRecipe) {
      setToast('This recipe is no longer available.')
      return
    }
    const recipe: Recipe = {
      id: editingRecipe?.id ?? uid(),
      name: String(form.get('name')).trim(),
      description: String(form.get('description') ?? '').trim(),
      instructions: String(form.get('instructions') ?? '').trim(),
      addedAt: recordAddedAt(editingRecipe),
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
    if (formHasOverlongText(event.currentTarget)) {
      setToast('One or more fields exceed their character limit.')
      return
    }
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
      addedAt: editingProfile?.addedAt,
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
    if (formHasOverlongText(event.currentTarget)) {
      setToast('One or more fields exceed their character limit.')
      return
    }
    if (editingRecord?.kind === 'equipment' && !editingEquipment) {
      setToast('This gear item is no longer available.')
      return
    }
    const purchasedAt = String(form.get('purchasedAt') ?? '') || undefined
    const priceValue = String(form.get('price') ?? '').trim()
    const item: EquipmentItem = {
      id: editingEquipment?.id ?? uid(),
      type: selectedEquipmentKind,
      name: String(form.get('name')).trim(),
      price: priceValue === '' ? undefined : Number(priceValue),
      purchasedAt,
      addedAt: editingEquipment?.addedAt,
    }
    setData((current) => ({
      ...current,
      equipment: editingEquipment
        ? current.equipment.map((currentItem) => currentItem.id === item.id ? item : currentItem)
        : [item, ...current.equipment],
    }))
    const gearLabel = equipmentItemLabel(selectedEquipmentKind)
    pushToast(editingEquipment ? `${gearLabel} updated` : `${gearLabel} added to your gear`)
  }
  const saveBrew = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (formHasOverlongText(event.currentTarget)) {
      setToast('One or more fields exceed their character limit.')
      return
    }
    if (editingRecord?.kind === 'brew' && !editingBrew) {
      setToast('This brew is no longer available.')
      return
    }
    const beanId = String(form.get('beanId') ?? '')
    const brewBean = data.beans.find((bean) => bean.id === beanId)
    if (!brewBean) {
      setToast('This coffee bag is no longer available.')
      return
    }
    if (brewBean.finished && editingBrew?.beanId !== brewBean.id) {
      setToast('Mark this coffee bag active before logging another brew.')
      return
    }
    const grindSetting = String(form.get('grindSize') ?? '').trim()
    const temperatureInput = String(form.get('temperatureC') ?? '').trim()
    const brew: Brew = {
      id: editingBrew?.id ?? uid(),
      brewedAt: String(form.get('brewedAt')),
      beanId,
      waterId: String(form.get('waterId')),
      recipeId: String(form.get('recipeId')),
      profileId: String(form.get('profileId')),
      beansG: Number(form.get('beansG')),
      waterG: Number(form.get('waterG')),
      temperatureC: temperatureInput ? displayToCelsius(Number(temperatureInput), data.temperatureUnit) : 0,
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
      const latestBrew = getLatestBrew(brews)
      return {
        ...current,
        beans,
        brews,
        lastUsedRecipeId: latestBrew?.recipeId ?? '',
        lastUsedProfileId: latestBrew?.profileId ?? '',
        lastUsedBeanId: latestBrew?.beanId ?? '',
        lastUsedWaterId: latestBrew?.waterId ?? '',
      }
    })
    pushToast(editingBrew ? 'Brew updated' : 'Brew saved to your journal')
  }

  const exportData = async () => {
    try {
      const zip = new JSZip()
      const datasets: Record<string, { rows: Record<string, unknown>[]; headers: string[] }> = {
        'coffee-bags.csv': { rows: data.beans, headers: ['id', 'name', 'roaster', 'country', 'region', 'process', 'elevationMin', 'elevationMax', 'varietals', 'notes', 'farm', 'remarks', 'price', 'weightG', 'remainingG', 'finished', 'roastLevel', 'storage', 'purchasedAt', 'color', 'addedAt'] },
        'water.csv': { rows: data.waters, headers: ['id', 'name', 'addedAt'] },
        'recipes.csv': { rows: data.recipes, headers: ['id', 'name', 'description', 'instructions', 'addedAt'] },
        'gear.csv': { rows: data.equipment.map((item) => ({ ...item, type: equipmentItemLabel(item.type) })), headers: ['id', 'type', 'name', 'price', 'purchasedAt', 'addedAt'] },
        'gear-profiles.csv': { rows: data.profiles.map(({ id, name, equipmentIds, addedAt }) => ({ id, name, gearIds: equipmentIds, addedAt })), headers: ['id', 'name', 'gearIds', 'addedAt'] },
        'brews.csv': { rows: data.brews, headers: ['id', 'brewedAt', 'beanId', 'waterId', 'recipeId', 'profileId', 'beansG', 'waterG', 'temperatureC', 'drawdownSeconds', 'grindSize', 'notes', 'comments', 'rating', 'nextSteps'] },
        'profile.csv': { rows: [{ currency: data.currency, temperatureUnit: data.temperatureUnit }], headers: ['currency', 'temperatureUnit'] },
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
    const temperatureUnitValue = String(formData.get('temperatureUnit'))
    if (temperatureUnitValue !== 'C' && temperatureUnitValue !== 'F') {
      setToast('Choose a temperature unit.')
      return
    }
    const temperatureUnit: TemperatureUnit = temperatureUnitValue
    const hasEntries = data.beans.length > 0 || data.equipment.some((item) => item.price != null)
    if (hasEntries && currency !== data.currency && !window.confirm('Existing prices will not be converted. Continue with the new display currency?')) return
    setData((current) => ({ ...current, currency, temperatureUnit }))
    pushToast('Preferences updated')
  }

  const deleteBrew = (id: string) => {
    const brew = data.brews.find((item) => item.id === id)
    if (!brew) {
      setToast('This brew is no longer available.')
      return
    }
    if (!window.confirm('Delete this brew from your journal?')) return
    setData((current) => {
      const brews = current.brews.filter((currentBrew) => currentBrew.id !== id)
      const latestBrew = getLatestBrew(brews)
      return {
        ...current,
        beans: current.beans.map((bean) => bean.id === brew.beanId && !bean.finished
          ? { ...bean, remainingG: Math.min(bean.weightG, bean.remainingG + brew.beansG) }
          : bean),
        brews,
        lastUsedRecipeId: latestBrew?.recipeId ?? '',
        lastUsedProfileId: latestBrew?.profileId ?? '',
        lastUsedBeanId: latestBrew?.beanId ?? '',
        lastUsedWaterId: latestBrew?.waterId ?? '',
      }
    })
    setViewBrewId(null)
    setViewRecord(null)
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
    setViewRecord(null)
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
    setViewRecord(null)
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
    setViewRecord(null)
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
    setViewRecord(null)
    setToast('Gear profile deleted')
  }

  const openBeanDetails = (beanId: string) => {
    setSelectedBeanId(beanId)
    setActiveSection('coffee')
  }

  const openBrewDetails = (brewId: string) => {
    setViewBrewId(brewId)
    setReturnToBrewId(null)
  }

  const renderBrewRows = (items: Brew[]) => (
    items.map((brew) => {
      return (
        <article className="brew-row" key={brew.id}>
          <button aria-label={`View ${formatDate(brew.brewedAt)} brew details`} className="brew-row-main" onClick={() => openBrewDetails(brew.id)} type="button">
            <span className="brew-date">{formatDate(brew.brewedAt, { month: 'short', day: '2-digit' })}</span>
            <span className="brew-note-preview">{brew.comments || 'No written note'}</span>
            <span className="brew-rating"><span className="brew-rating-label">Rating</span><Star size={14} fill="currentColor" /> {brew.rating ? brew.rating.toFixed(1) : '—'}</span>
          </button>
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
          </div>
          <div className="topbar-actions">
            <button aria-label="Settings" className="settings-button" onClick={() => openModal('settings')} title="Settings" type="button"><Settings aria-hidden="true" size={16} /></button>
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
                      </div>
                      <div className="bean-tasting-notes">{selectedBean.notes.length ? selectedBean.notes.map((note) => <span key={note}>{note}</span>) : <span className="muted">No notes</span>}</div>
                    </div>
                  </div>
                  <div className="bean-details-content">
                    <div className="bean-detail-grid">
                      <DetailItem label="Country" value={selectedBean.country} />
                      <DetailItem label="Region" value={selectedBean.region} />
                      <DetailItem label="Farm" value={selectedBean.farm} />
                      <DetailItem label="Processing" value={selectedBean.process} />
                      <DetailItem label="Elevation" value={selectedBeanElevation ? `${selectedBeanElevation} masl` : ''} />
                      <DetailItem label="Varietal" value={selectedBean.varietals.join(', ')} />
                      <DetailItem label="Storage method" value={selectedBean.storage} />
                    </div>
                    <div className="bean-purchase-grid">
                      <DetailItem label="Price" value={formatCurrency(selectedBean.price, data.currency)} />
                      <DetailItem label="Bag weight" value={`${selectedBean.weightG} g`} />
                      <DetailItem label="Cost per gram" value={`${formatCurrency(selectedBean.price / selectedBean.weightG, data.currency)} / g`} />
                      <DetailItem label="Purchased" value={formatDate(selectedBean.purchasedAt, { month: 'short', day: 'numeric', year: 'numeric' })} />
                      <DetailItem label="Added" value={selectedBean.addedAt ? formatDate(selectedBean.addedAt, { month: 'short', day: 'numeric', year: 'numeric' }) : ''} />
                      <DetailItem label="Status" value={selectedBean.finished ? 'Finished' : `${selectedBean.remainingG} g remaining`} />
                    </div>
                    {selectedBean.remarks && <div className="bean-remarks"><span>Notes</span><p>{selectedBean.remarks}</p></div>}
                    <div className="bean-detail-actions">
                      <button className="button button-outline" onClick={() => toggleBeanFinished(selectedBean.id)} type="button">{selectedBean.finished ? 'Mark active' : 'Mark finished'}</button>
                      <button className="button button-outline" onClick={() => openEditModal({ kind: 'coffee', id: selectedBean.id })} type="button">Edit</button>
                      <button className="button button-outline" onClick={() => deleteBean(selectedBean.id)} type="button">Delete</button>
                    </div>
                  </div>
                </section>
                <section className="panel bag-brews-panel">
                  <div className="panel-heading recent-heading"><h2>{selectedBeanBrews.length} {selectedBeanBrews.length === 1 ? 'brew' : 'brews'}</h2><button className="button button-outline" disabled={selectedBean.finished} onClick={() => openBrewForm(selectedBean.id)} title={selectedBean.finished ? 'Mark this bag active to log another brew' : undefined} type="button">Log brew</button></div>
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
                  {data.beans.map((bean) => <CoffeeCard bean={bean} key={bean.id} onOpen={() => openBeanDetails(bean.id)} brewCount={data.brews.filter((brew) => brew.beanId === bean.id).length} />)}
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
                {data.waters.map((water) => <button aria-label={`View ${water.name} water details`} className="water-row water-row-button" key={water.id} onClick={() => openRecordDetails({ kind: 'water', id: water.id })} type="button"><span><strong>{water.name}</strong></span></button>)}
                {!data.waters.length && <EmptyState title="No water saved" text="Add water to use in a brew." />}
              </div>
            </section>
          </div>
        )}

        {activeSection === 'recipes' && (
          <div className="page-content">
            <PageTitle incomplete={!data.recipes.length} title="Recipes" action={<button className="button button-dark" onClick={() => openModal('recipe')} type="button">Add recipe</button>} />
            <section className="recipe-grid">
              {data.recipes.map((recipe) => <RecipeCard isLastUsed={recipe.id === previousBrew?.recipeId} key={recipe.id} onOpen={() => openRecordDetails({ kind: 'recipe', id: recipe.id })} recipe={recipe} />)}
              {!data.recipes.length && <div className="panel empty-panel recipe-empty-panel"><EmptyState title="No recipes added" text="Add a recipe before brewing." /><button className="button button-dark" onClick={() => openModal('recipe')} type="button">Add recipe</button></div>}
            </section>
          </div>
        )}

        {activeSection === 'equipment' && (
          <div className="page-content">
            <PageTitle title="Gear" />
            <section className="gear-inventory-grid">
              {equipmentKinds.map((kind) => {
                const items = data.equipment.filter((item) => item.type === kind)
                const Icon = equipmentIcons[kind]
                return <div className="panel gear-kind-panel" key={kind}>
                  <div className="gear-kind-heading"><div className="gear-kind-heading-copy"><span aria-hidden="true" className="gear-kind-icon"><Icon size={16} /></span><span><strong>{equipmentLabels[kind]}{!items.length && <RequirementMark label={equipmentLabels[kind]} />}</strong></span></div><button aria-label={`Add ${equipmentItemLabel(kind)}`} className="round-link" onClick={() => openEquipmentModal(kind)} type="button">+</button></div>
                  {items.map((item) => <button aria-label={`View ${item.name} ${equipmentItemLabel(kind).toLowerCase()} details`} className="gear-item-row gear-item-button" key={item.id} onClick={() => openRecordDetails({ kind: 'equipment', id: item.id })} type="button"><span><strong>{item.name}</strong></span></button>)}
                  {!items.length && <p className="gear-empty">None saved.</p>}
                </div>
              })}
            </section>
            <section className="panel profile-section">
              <div className="panel-heading"><h2>Gear profiles{!data.profiles.length && <RequirementMark label="Gear profile" />}</h2><button className="button button-outline" disabled={equipmentKinds.some((kind) => !data.equipment.some((item) => item.type === kind))} onClick={() => openModal('profile')} type="button">Create profile</button></div>
              {data.profiles.map((profile) => <button aria-label={`View ${profile.name} gear profile details`} className="profile-card profile-card-button" key={profile.id} onClick={() => openRecordDetails({ kind: 'profile', id: profile.id })} type="button"><span className="profile-card-heading"><strong>{profile.name}</strong></span><span className="gear-tags">{profile.equipmentIds.map((id) => equipmentById.get(id)).filter((item): item is EquipmentItem => Boolean(item)).map((item) => <span key={item.id}>{equipmentItemLabel(item.type)}: {item.name}</span>)}</span>{profile.id === previousBrew?.profileId && <span className="profile-card-footer"><span className="default-pill last-used-pill">Last used</span></span>}</button>)}
              {!data.profiles.length && <EmptyState title="No profiles" text="Add one of each gear type to create a profile." />}
              {equipmentKinds.some((kind) => !data.equipment.some((item) => item.type === kind)) && <p className="profile-requirement">Add one brewer, kettle, grinder, and scale.</p>}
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
          <div className="record-detail">
            <BrewDetails
              brew={selectedBrew}
              bean={beansById.get(selectedBrew.beanId)}
              onOpenProfile={() => openRelatedRecordFromBrew(selectedBrew.id, { kind: 'profile', id: selectedBrew.profileId })}
              onOpenRecipe={() => openRelatedRecordFromBrew(selectedBrew.id, { kind: 'recipe', id: selectedBrew.recipeId })}
              profile={profilesById.get(selectedBrew.profileId)}
              recipe={recipesById.get(selectedBrew.recipeId)}
              temperatureUnit={data.temperatureUnit}
              water={watersById.get(selectedBrew.waterId)}
            />
            <RecordDetailActions
              onDelete={() => deleteBrew(selectedBrew.id)}
              onEdit={() => openEditModal({ kind: 'brew', id: selectedBrew.id })}
            />
          </div>
        </ModalShell>
      )}

      {viewedWater && (
        <ModalShell title={`Water · ${viewedWater.name}`} onClose={() => setViewRecord(null)}>
          <div className="record-detail">
            <div className="record-fact-grid">
              <DetailItem label="Used in brews" value={String(data.brews.filter((brew) => brew.waterId === viewedWater.id).length)} />
            </div>
            <RecordDetailActions
              onDelete={() => deleteWater(viewedWater.id)}
              onEdit={() => openEditModal({ kind: 'water', id: viewedWater.id })}
            />
          </div>
        </ModalShell>
      )}

      {viewedRecipe && (
        <ModalShell
          headerAction={returnToBrewId && <button className="back-link back-to-brew" onClick={returnToBrew} type="button">Back to brew</button>}
          title={`Recipe · ${viewedRecipe.name}`}
          onClose={closeRecordDetails}
        >
          <div className="record-detail">
            <div className="record-fact-grid">
              <DetailItem label="Used in brews" value={String(data.brews.filter((brew) => brew.recipeId === viewedRecipe.id).length)} />
            </div>
            {viewedRecipe.description && <section className="record-detail-section"><div className="eyebrow">ABOUT THIS RECIPE</div><p>{viewedRecipe.description}</p></section>}
            <section className="record-detail-section">
              <div className="eyebrow">BREW INSTRUCTIONS</div>
              <p className="recipe-instructions-text">{viewedRecipe.instructions || 'No brew instructions added yet.'}</p>
            </section>
            {!returnToBrewId && (
              <RecordDetailActions
                onDelete={() => deleteRecipe(viewedRecipe.id)}
                onEdit={() => openEditModal({ kind: 'recipe', id: viewedRecipe.id })}
              />
            )}
          </div>
        </ModalShell>
      )}

      {viewedEquipment && (
        <ModalShell title={`${viewedEquipment.type} · ${viewedEquipment.name}`} onClose={() => setViewRecord(null)}>
          <div className="record-detail">
            <div className="record-fact-grid">
              <DetailItem label="Price" value={typeof viewedEquipment.price === 'number' ? formatCurrency(viewedEquipment.price, data.currency) : ''} />
              <DetailItem label="Purchased" value={viewedEquipment.purchasedAt ? formatDate(viewedEquipment.purchasedAt, { month: 'short', day: 'numeric', year: 'numeric' }) : ''} />
              <DetailItem label="In gear profiles" value={String(data.profiles.filter((profile) => profile.equipmentIds.includes(viewedEquipment.id)).length)} />
              <DetailItem label="Used in brews" value={String(data.brews.filter((brew) => profilesById.get(brew.profileId)?.equipmentIds.includes(viewedEquipment.id)).length)} />
            </div>
            <RecordDetailActions
              onDelete={() => deleteEquipmentItem(viewedEquipment.id)}
              onEdit={() => openEditModal({ kind: 'equipment', id: viewedEquipment.id })}
            />
          </div>
        </ModalShell>
      )}

      {viewedProfile && (
        <ModalShell
          headerAction={returnToBrewId && <button className="back-link back-to-brew" onClick={returnToBrew} type="button">Back to brew</button>}
          title={`Gear profile · ${viewedProfile.name}`}
          onClose={closeRecordDetails}
        >
          <div className="record-detail">
            <div className="record-fact-grid">
              <DetailItem label="Used in brews" value={String(data.brews.filter((brew) => brew.profileId === viewedProfile.id).length)} />
              <DetailItem label="Status" value={viewedProfile.id === previousBrew?.profileId ? 'Last used' : 'Saved profile'} />
            </div>
            <section className="record-detail-section">
              <div className="eyebrow">GEAR IN THIS PROFILE</div>
              <div className="gear-tags record-detail-gear">{viewedProfile.equipmentIds.map((id) => equipmentById.get(id)).filter((item): item is EquipmentItem => Boolean(item)).map((item) => <span key={item.id}>{equipmentItemLabel(item.type)}: {item.name}</span>)}</div>
            </section>
            {!returnToBrewId && (
              <RecordDetailActions
                onDelete={() => deleteProfile(viewedProfile.id)}
                onEdit={() => openEditModal({ kind: 'profile', id: viewedProfile.id })}
              />
            )}
          </div>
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
                <Field label="Coffee bag" required>
                  {selectedBean && !editingBrew ? <><input name="beanId" type="hidden" value={selectedBean.id} /><div className="locked-choice">{selectedBean.name} · {selectedBean.roaster}</div></> : <select defaultValue={defaultBeanId} name="beanId" required>{brewableBeans.map((bean) => <option key={bean.id} value={bean.id}>{bean.name} — {bean.roaster}</option>)}</select>}
                </Field>
                <Field label="Brew date"><input defaultValue={editingBrew?.brewedAt ?? dateInputValue()} name="brewedAt" required type="date" /></Field>
                <Field label="Gear profile"><select defaultValue={defaultProfileId} name="profileId" required>{data.profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></Field>
                <Field label="Recipe"><select defaultValue={defaultRecipeId} name="recipeId" required>{data.recipes.map((recipe) => <option key={recipe.id} value={recipe.id}>{recipe.name}</option>)}</select></Field>
                <Field label="Water"><select defaultValue={defaultWaterId} name="waterId" required>{data.waters.map((water) => <option key={water.id} value={water.id}>{water.name}</option>)}</select></Field>
                <Field label="Grind setting"><input defaultValue={defaultBrewGrindSize} max={FIELD_LIMITS.grindSize} min="0" name="grindSize" placeholder="e.g. 24" step="any" type="number" /></Field>
                <Field label="Water temperature" unit={`°${data.temperatureUnit}`}><input defaultValue={defaultBrewTemperature} min={data.temperatureUnit === 'F' ? 32 : 0} max={data.temperatureUnit === 'F' ? 212 : 100} name="temperatureC" step={data.temperatureUnit === 'F' ? 1 : 0.1} type="number" /></Field>
                <div className="form-row two-col">
                  <Field label="Coffee dose" unit="g"><input defaultValue={defaultBrewDose} max={FIELD_LIMITS.coffeeDoseG} min="0.1" name="beansG" onChange={(event) => setBrewDose(Number(event.target.value))} required step="0.1" type="number" /></Field>
                  <Field label="Water" unit="g"><input defaultValue={defaultBrewWater} max={FIELD_LIMITS.waterWeightG} min="1" name="waterG" onChange={(event) => setBrewWater(Number(event.target.value))} required step="1" type="number" /></Field>
                </div>
                <div className="ratio-preview"><span>BREW RATIO</span><strong>1 : {brewDose > 0 ? (brewWater / brewDose).toFixed(1) : '—'}</strong><small>Water to coffee</small></div>
                <div className="field">
                  <span className="field-label">Drawdown</span>
                  <div className="drawdown-fields">
                    <label className="drawdown-input">
                      <input aria-label="Drawdown minutes" defaultValue={defaultBrewDrawdownMinutes} max={FIELD_LIMITS.drawdownMinutes} min="0" name="drawdownMinutes" step="1" type="number" />
                      <span aria-hidden="true">min</span>
                    </label>
                    <label className="drawdown-input">
                      <input aria-label="Drawdown seconds" defaultValue={defaultBrewDrawdownSeconds} max="59" min="0" name="drawdownSeconds" step="1" type="number" />
                      <span aria-hidden="true">sec</span>
                    </label>
                  </div>
                </div>
              </section>
              <section aria-label="Details for this brew" className="brew-form-section">
                <div className="brew-form-section-heading">
                  <h3>This brew</h3>
                  <p>Add the details that change from cup to cup.</p>
                </div>
                <div className="field"><label className="field-label">SCA descriptors <span className="field-hint">Choose all that apply</span></label><TastingWheel onChange={setBrewNotes} selected={brewNotes} /></div>
                <Field label="Notes"><textarea defaultValue={editingBrew?.comments ?? ''} maxLength={FIELD_LIMITS.longText} name="comments" placeholder="What stood out in this cup?" rows={2} /></Field>
                <div className="form-row two-col">
                  <fieldset className="rating-field">
                    <legend className="field-label">Rating <span className="field-hint">Optional</span></legend>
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
                  <Field label="Next time, I’ll..."><input defaultValue={editingBrew?.nextSteps ?? ''} maxLength={FIELD_LIMITS.longText} name="nextSteps" placeholder="Try a finer grind..." /></Field>
                </div>
              </section>
              <FormActions onCancel={closeModal} submitLabel={editingBrew ? 'Save changes' : 'Save brew'} />
            </form>
          )}

          {modal === 'coffee' && (
            <form className="form-grid" onSubmit={saveBean}>
              <CountryRegionFields
                country={editingBean?.country ?? ''}
                onChange={updateGeneratedBeanName}
                region={editingBean?.region ?? ''}
              />
              <Field label="Farm"><input defaultValue={editingBean?.farm ?? ''} maxLength={FIELD_LIMITS.text} name="farm" onChange={(event) => { if (event.currentTarget.form) updateGeneratedBeanName(event.currentTarget.form) }} placeholder="Farm or producer" /></Field>
              <Field label="Elevation" unit="masl">
                <div className="range-inputs">
                  <input aria-label="Minimum elevation" defaultValue={editingBean?.elevationMin ?? ''} max={FIELD_LIMITS.elevationMasl} min="0" name="elevationMin" placeholder="From" type="number" />
                  <input aria-label="Maximum elevation" defaultValue={editingBean?.elevationMax ?? ''} max={FIELD_LIMITS.elevationMasl} min="0" name="elevationMax" placeholder="To" type="number" />
                </div>
              </Field>
              <Field label="Varietal" required><TagInput initialValues={editingBean?.varietals ?? []} name="varietals" placeholder="Type a varietal (Enter or comma to add)" suggestions={coffeeVarietalSuggestions} /></Field>
              <Field label="Processing"><input defaultValue={editingBean?.process ?? ''} list="coffee-processing-options" maxLength={FIELD_LIMITS.text} name="process" onChange={(event) => { if (event.currentTarget.form) updateGeneratedBeanName(event.currentTarget.form) }} placeholder="Washed" required /></Field>
              <datalist id="coffee-processing-options">
                {coffeeProcessingOptions.map((option) => <option key={option} value={option} />)}
              </datalist>
              <Field label="Roast level"><select defaultValue={editingBean?.roastLevel ?? ''} name="roastLevel" required><option value="">Choose roast</option><option>Ultra light</option><option>Light</option><option>Light-medium</option><option>Medium</option><option>Medium-dark</option><option>Dark</option></select></Field>
              <Field label="Roaster"><input defaultValue={editingBean?.roaster ?? ''} maxLength={FIELD_LIMITS.text} name="roaster" placeholder="e.g. September Coffee" required /></Field>
              <Field label="Bag name"><input defaultValue={editingBean?.name ?? ''} maxLength={FIELD_LIMITS.text} name="name" onChange={() => { manualBeanName.current = true }} placeholder="Generated from origin and processing" required /></Field>
              <Field label="Tasting notes"><TagInput initialValues={editingBean?.notes ?? []} name="notes" placeholder="Type a tasting note (Enter or comma to add)" required={false} suggestions={coffeeTastingNoteSuggestions} /></Field>
              <div className="form-row two-col">
                <Field label="Price" unit={data.currency}><input defaultValue={editingBean?.price ?? 25} max={FIELD_LIMITS.coffeeBagPrice} min="0" name="price" placeholder="25.00" required step="0.01" type="number" /></Field>
                <Field label="Bag weight" unit="g"><input defaultValue={editingBean?.weightG ?? 250} max={FIELD_LIMITS.coffeeBagWeightG} min="1" name="weightG" placeholder="250" required type="number" /></Field>
              </div>
              <Field label="Purchase on"><input defaultValue={editingBean?.purchasedAt ?? dateInputValue()} name="purchasedAt" type="date" /></Field>
              <Field label="Storage method"><input defaultValue={editingBean?.storage ?? data.beans[0]?.storage ?? ''} maxLength={FIELD_LIMITS.text} name="storage" placeholder="Airtight canister, freezer..." /></Field>
              <Field label="Additional remarks"><textarea defaultValue={editingBean?.remarks ?? ''} maxLength={FIELD_LIMITS.longText} name="remarks" placeholder="Anything else to remember about this bag?" rows={2} /></Field>
              <FormActions onCancel={closeModal} submitLabel={editingBean ? 'Save changes' : 'Add to shelf'} />
            </form>
          )}

          {modal === 'water' && (
            <form className="form-grid" onSubmit={saveWater}>
              <Field label="Water name / kind"><input autoFocus defaultValue={editingWater?.name ?? ''} maxLength={FIELD_LIMITS.text} name="name" placeholder="e.g. Filtered tap water" required /></Field>
              <FormActions onCancel={closeModal} submitLabel={editingWater ? 'Save changes' : 'Add water'} />
            </form>
          )}

          {modal === 'recipe' && (
            <form className="form-grid" onSubmit={saveRecipe}>
              <Field label="Recipe name"><input autoFocus defaultValue={editingRecipe?.name ?? ''} maxLength={FIELD_LIMITS.text} name="name" placeholder="My morning pour over" required /></Field>
              <Field label="Description"><textarea defaultValue={editingRecipe?.description ?? ''} maxLength={FIELD_LIMITS.longText} name="description" placeholder="A short note about this recipe..." rows={2} /></Field>
              <Field label="Brew instructions"><textarea defaultValue={editingRecipe?.instructions ?? ''} maxLength={FIELD_LIMITS.recipeInstructions} name="instructions" placeholder={'Rinse filter and preheat brewer\nBloom with 45 g water for 30 seconds\nPour to 250 g in slow circles'} rows={5} /></Field>
              <FormActions onCancel={closeModal} submitLabel={editingRecipe ? 'Save changes' : 'Save recipe'} />
            </form>
          )}

          {modal === 'equipment' && (
            <form className="form-grid" onSubmit={saveEquipmentItem}>
              <Field label={`${equipmentItemLabel(selectedEquipmentKind)} name`}><input autoFocus defaultValue={editingEquipment?.name ?? ''} maxLength={FIELD_LIMITS.text} name="name" placeholder={equipmentExamples[selectedEquipmentKind]} required /></Field>
              <Field label="Purchase price" unit={data.currency}><input defaultValue={editingEquipment?.price ?? ''} max={FIELD_LIMITS.equipmentPrice} min="0" name="price" placeholder="0.00" step="0.01" type="number" /></Field>
              <Field label="Purchase date"><input defaultValue={editingEquipment?.purchasedAt ?? ''} name="purchasedAt" type="date" /></Field>
              <p className="form-hint">Gear profiles are built from your saved items.</p>
              <FormActions onCancel={closeModal} submitLabel={editingEquipment ? 'Save changes' : `Add ${equipmentItemLabel(selectedEquipmentKind).toLowerCase()}`} />
            </form>
          )}

          {modal === 'profile' && (
            <form className="form-grid" onSubmit={saveEquipmentProfile}>
              <Field label="Profile name"><input autoFocus defaultValue={editingProfile?.name ?? ''} maxLength={FIELD_LIMITS.text} name="name" placeholder="Everyday pour over" required /></Field>
              {equipmentKinds.map((kind) => <Field key={kind} label={equipmentItemLabel(kind)}><select defaultValue={editingProfile?.equipmentIds.find((id) => data.equipment.some((item) => item.id === id && item.type === kind)) ?? ''} name={kind} required><option disabled value="">Choose your {equipmentItemLabel(kind).toLowerCase()}</option>{data.equipment.filter((item) => item.type === kind).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>)}
              <p className="form-hint">A profile needs one saved brewer, kettle, grinder, and scale.</p>
              <FormActions onCancel={closeModal} submitLabel={editingProfile ? 'Save changes' : 'Save profile'} />
            </form>
          )}

          {modal === 'settings' && (
            <div className="settings-layout">
              <form className="form-grid settings-preferences" onSubmit={updatePreferences}>
                <section aria-labelledby="settings-preferences-title" className="settings-section">
                  <h3 id="settings-preferences-title">Preferences</h3>
                  <section aria-labelledby="settings-units-title" className="settings-units">
                    <h4 id="settings-units-title">Units</h4>
                    <Field label="Temperature"><select defaultValue={data.temperatureUnit} name="temperatureUnit"><option value="C">Celsius (°C)</option><option value="F">Fahrenheit (°F)</option></select></Field>
                    <Field label="Currency"><select defaultValue={data.currency} name="currency">{['USD', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'SGD', 'JPY', 'HKD'].map((currency) => <option key={currency}>{currency}</option>)}</select></Field>
                    <p className="form-hint">Changing currency won’t convert existing values.</p>
                  </section>
                </section>
                <FormActions onCancel={closeModal} submitLabel="Save preferences" />
              </form>
              <section aria-labelledby="settings-account-title" className="settings-section settings-account">
                <h3 id="settings-account-title">Account</h3>
                <div className="settings-account-email"><span>Signed in as</span><strong>{user.email}</strong></div>
                <div className="settings-account-actions">
                  <div className="settings-account-export">
                    <button className="button button-outline" disabled={deleteBusy} onClick={() => void exportData()} type="button">Export data</button>
                    <p>Download your journal as a ZIP of CSV files.</p>
                  </div>
                  <div className="settings-account-delete">
                    <p id="settings-delete-warning">Permanently remove your account, journal, and sign-in data. This can’t be undone.</p>
                    <button
                      aria-describedby="settings-delete-warning"
                      className="button button-outline settings-delete-button"
                      disabled={deleteBusy}
                      onClick={() => void deleteAccount()}
                      type="button"
                    >
                      {deleteBusy ? 'Deleting account…' : 'Delete account'}
                    </button>
                    {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
                  </div>
                  {signOutError && <p className="form-error" role="alert">{signOutError}</p>}
                  <button
                    className="button button-outline"
                    disabled={deleteBusy}
                    onClick={() => {
                      void saveBeforeSignOut()
                    }}
                    type="button"
                  >
                    Sign out
                  </button>
                </div>
              </section>
            </div>
          )}
        </ModalShell>
      )}
      {toast && <div className="toast" role="status"><Check size={16} /> {toast}</div>}
    </div>
  )
}

function CoffeeCard({
  bean,
  brewCount,
  onOpen,
}: {
  bean: CoffeeBean
  brewCount: number
  onOpen: () => void
}) {
  const percent = Math.max(0, Math.min(100, Math.round((bean.remainingG / bean.weightG) * 100)))
  return (
    <article className={`coffee-card coffee-${bean.color}${bean.finished ? ' coffee-card-finished' : ''}`}>
      <button aria-label={`Open ${bean.name}, ${brewCount} brews`} className="coffee-card-open" onClick={onOpen} type="button">
        <div className="coffee-card-top"><span className="coffee-badge">{bean.roastLevel || '—'}</span><span className="bag-brew-count">{brewCount} {brewCount === 1 ? 'brew' : 'brews'}</span></div>
        <div className="coffee-card-copy"><span className="coffee-roaster">{bean.roaster}</span><h3>{bean.name}</h3><p>{[bean.country, bean.region].filter(Boolean).join(' · ') || '—'}</p><div className="tasting-preview">{bean.notes.slice(0, 3).map((note) => <span key={note}>{note}</span>)}</div></div>
        <div className="coffee-card-bottom"><span className="bag-weight">{bean.weightG} g bag</span><span className="remaining-tag">{bean.finished ? 'Finished' : `${bean.remainingG}g left`}</span></div>
        <div className="bean-progress"><span style={{ width: `${bean.finished ? 0 : percent}%` }} /></div>
      </button>
    </article>
  )
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return <div className="bean-detail-item"><span>{label}</span><strong>{value || 'Not recorded'}</strong></div>
}

function RecipeCard({
  recipe,
  isLastUsed,
  onOpen,
}: {
  recipe: Recipe
  isLastUsed: boolean
  onOpen: () => void
}) {
  return (
    <button aria-label={`View ${recipe.name} recipe details`} className="panel recipe-card recipe-card-button" onClick={onOpen} type="button">
      <h2>{recipe.name}</h2>
      {recipe.description && <p className="recipe-description">{recipe.description}</p>}
      {isLastUsed && <span className="recipe-card-footer"><span className="default-pill">Last used</span></span>}
    </button>
  )
}

function BrewDetails({
  brew,
  bean,
  recipe,
  profile,
  temperatureUnit,
  water,
  onOpenRecipe,
  onOpenProfile,
}: {
  brew: Brew
  bean?: CoffeeBean
  recipe?: Recipe
  profile?: EquipmentProfile
  temperatureUnit: TemperatureUnit
  water?: WaterProduct
  onOpenRecipe: () => void
  onOpenProfile: () => void
}) {
  return (
    <div className="brew-detail">
      <div className="brew-detail-rating"><span>Rating</span>{brew.rating ? <><Star size={16} fill="currentColor" /> {brew.rating} / 5</> : 'Not rated'}</div>
      <section className="brew-detail-section">
        <div className="eyebrow">FLAVOUR & TASTING NOTES</div>
        <div className="bean-tasting-notes">{brew.notes.length ? brew.notes.map((note) => <span key={note}>{tastingNoteLabel(note)}</span>) : <span className="muted">No tasting notes saved.</span>}</div>
        {brew.comments && <p className="brew-comment">“{brew.comments}”</p>}
        {brew.nextSteps && <div className="next-step"><strong>Next time</strong><span>{brew.nextSteps}</span></div>}
      </section>
      <section className="brew-detail-section">
        <div className="eyebrow">COFFEE & WATER</div>
        <div className="brew-source-grid">
          <DetailItem label="Coffee bag" value={bean ? `${bean.name} · ${bean.roaster}` : ''} />
          <DetailItem label="Water source" value={water?.name ?? ''} />
        </div>
      </section>
      <section className="brew-detail-section">
        <div className="eyebrow">BREW PARAMETERS</div>
        <div className="brew-parameter-grid">
          <DetailItem label="Coffee dose" value={`${brew.beansG} g`} />
          <DetailItem label="Water weight" value={`${brew.waterG} g`} />
          <DetailItem label="Ratio" value={`1 : ${brew.beansG ? (brew.waterG / brew.beansG).toFixed(1) : '—'}`} />
          <DetailItem label="Temperature" value={brew.temperatureC ? formatTemperature(brew.temperatureC, temperatureUnit) : ''} />
          <DetailItem label="Drawdown" value={brew.drawdownSeconds ? `${Math.floor(brew.drawdownSeconds / 60)}:${String(brew.drawdownSeconds % 60).padStart(2, '0')}` : ''} />
          <DetailItem label="Grind setting" value={brew.grindSize === null ? '' : String(brew.grindSize)} />
        </div>
      </section>
      <section className="brew-detail-section">
        <h3>Recipe</h3>
        {recipe
          ? <button className="brew-related-link" onClick={onOpenRecipe} type="button">{recipe.name}</button>
          : <p>Recipe unavailable</p>}
      </section>
      <section className="brew-detail-section">
        <h3>Gear Profile</h3>
        {profile
          ? <button className="brew-related-link" onClick={onOpenProfile} type="button">{profile.name}</button>
          : <p>Profile unavailable</p>}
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

function TagInput({ initialValues, name, placeholder, required = true, suggestions = [] }: { initialValues: string[]; name: string; placeholder: string; required?: boolean; suggestions?: string[] }) {
  const [values, setValues] = useState(initialValues)
  const [draft, setDraft] = useState('')
  const [limitMessage, setLimitMessage] = useState('')

  const addValues = (value: string) => {
    const additions = value.split(',').map((item) => item.trim()).filter(Boolean)
    if (!additions.length) return
    if (additions.some((item) => item.length > FIELD_LIMITS.tag)) {
      setLimitMessage(`Each item can be up to ${FIELD_LIMITS.tag} characters.`)
      return
    }
    const seen = new Set(values.map((item) => item.toLowerCase()))
    const uniqueAdditions = additions.filter((item) => {
      const key = item.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (values.length + uniqueAdditions.length > FIELD_LIMITS.tags) {
      setLimitMessage(`You can add up to ${FIELD_LIMITS.tags} items.`)
      return
    }
    setValues([...values, ...uniqueAdditions])
    setDraft('')
    setLimitMessage('')
  }

  return (
    <div className="tag-input-control">
      {values.length > 0 && <div className="tag-input-chips">{values.map((value) => (
        <span className="tag-input-chip" key={value}>
          {value}
          <button aria-label={`Remove ${value}`} onClick={() => { setValues((current) => current.filter((item) => item !== value)); setLimitMessage('') }} type="button">×</button>
        </span>
      ))}</div>}
      <input
        autoComplete="off"
        list={suggestions.length ? `${name}-suggestions` : undefined}
        name={`${name}Entry`}
        onBlur={() => addValues(draft)}
        onChange={(event) => { setDraft(event.target.value); setLimitMessage('') }}
        aria-describedby={`${name}-limits`}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault()
            addValues(draft)
          } else if (event.key === 'Backspace' && !draft && values.length) {
            setValues((current) => current.slice(0, -1))
          }
        }}
        placeholder={placeholder}
        required={required && values.length === 0}
        maxLength={FIELD_LIMITS.tags * (FIELD_LIMITS.tag + 2)}
        title={`Up to ${FIELD_LIMITS.tags} items, ${FIELD_LIMITS.tag} characters each`}
        type="text"
        value={draft}
      />
      <p className="form-hint" id={`${name}-limits`} role="status">
        {limitMessage || `Up to ${FIELD_LIMITS.tags} items, ${FIELD_LIMITS.tag} characters each.`}
      </p>
      {suggestions.length > 0 && (
        <datalist id={`${name}-suggestions`}>
          {suggestions.map((suggestion) => <option key={suggestion} value={suggestion} />)}
        </datalist>
      )}
      <input name={name} type="hidden" value={values.join(', ')} />
    </div>
  )
}

function CountryRegionFields({
  country,
  onChange,
  region,
}: {
  country: string
  onChange: (form: HTMLFormElement) => void
  region: string
}) {
  const [countryValue, setCountryValue] = useState(country)
  const matchingCountry = Object.keys(coffeeOriginRegions).find(
    (name) => name.toLocaleLowerCase() === countryValue.trim().toLocaleLowerCase(),
  )
  const regions = matchingCountry ? coffeeOriginRegions[matchingCountry] : []

  const updateGeneratedName = (form: HTMLFormElement | null) => {
    if (form) onChange(form)
  }

  return (
    <>
      <Field label="Country">
        <input
          autoFocus
          defaultValue={country}
          list="coffee-country-options"
          maxLength={FIELD_LIMITS.text}
          name="country"
          onChange={(event) => {
            setCountryValue(event.currentTarget.value)
            updateGeneratedName(event.currentTarget.form)
          }}
          placeholder="Colombia"
          required
        />
      </Field>
      <datalist id="coffee-country-options">
        {Object.keys(coffeeOriginRegions).map((name) => <option key={name} value={name} />)}
      </datalist>
      <Field label="Region">
        <input
          defaultValue={region}
          list="coffee-region-options"
          maxLength={FIELD_LIMITS.text}
          name="region"
          onChange={(event) => updateGeneratedName(event.currentTarget.form)}
          placeholder="Huila"
        />
      </Field>
      <datalist id="coffee-region-options">
        {regions.map((name) => <option key={name} value={name} />)}
      </datalist>
    </>
  )
}

function Field({ label, unit, hint, required = false, children }: { label: string; unit?: string; hint?: string; required?: boolean; children: ReactNode }) {
  return <label className={`field${required ? ' field-required' : ''}`}><span className="field-label">{label}{hint && <span className="field-hint">{hint}</span>}{unit && <span className="field-unit">{unit}</span>}</span>{children}</label>
}

function FormActions({ onCancel, submitLabel }: { onCancel: () => void; submitLabel: string }) {
  return <div className="form-actions"><button className="button button-light" onClick={onCancel} type="button">Cancel</button><button className="button button-dark" type="submit">{submitLabel} <ArrowRight size={15} /></button></div>
}

function RecordDetailActions({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="record-detail-actions">
      <button className="button button-outline" onClick={onEdit} type="button">Edit</button>
      <button className="button button-danger" onClick={onDelete} type="button">Delete</button>
    </div>
  )
}

function ModalShell({ title, onClose, children, headerAction }: { title: string; onClose: () => void; children: ReactNode; headerAction?: ReactNode }) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section aria-labelledby="modal-title" aria-modal="true" className="modal" role="dialog">
        <header className="modal-header">
          <h2 id="modal-title">{title}</h2>
          <div className="modal-header-actions">
            {headerAction}
            <button aria-label="Close dialog" className="modal-close" onClick={onClose} type="button">×</button>
          </div>
        </header>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  )
}

function modalTitle(modal: Exclude<Modal, null>, equipmentKind: EquipmentKind, editing = false) {
  if (modal === 'equipment') return `${editing ? 'Edit' : 'Add'} ${equipmentItemLabel(equipmentKind).toLowerCase()}`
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

    const result = await response.json() as { data: StoredAppData | null }
    setUser(nextUser)
    let localJournalWarning = ''
    let hasImportableLocalJournal = false
    try {
      if (hasLocalJournal()) {
        const localOwnerId = localStorage.getItem(LOCAL_OWNER_KEY)
        if (localOwnerId && localOwnerId !== nextUser.id) {
          localJournalWarning = 'A local journal copy associated with another account was not imported.'
        } else if (result.data) {
          if (localOwnerId === null) localStorage.setItem(LOCAL_OWNER_KEY, nextUser.id)
        } else {
          hasImportableLocalJournal = true
        }
      }
    } catch (storageError) {
      console.error('Could not safely check the old local journal.', storageError)
      localJournalWarning = 'This browser has an older local journal that could not be safely associated with an account.'
    }

    if (result.data) {
      setJournal(normalizeJournalData(result.data))
      setLocalJournal(null)
      setImportWarning(localJournalWarning)
      setStatus('ready')
      return
    }

    if (hasImportableLocalJournal) {
      setLocalJournal(readData())
      setStatus('importing')
      return
    }
    setJournal(initialData())
    setLocalJournal(null)
    setImportWarning(localJournalWarning)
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

  async function finishFirstJournal(nextJournal: AppData, journalUser: JournalUser) {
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
        localStorage.removeItem(LOCAL_OWNER_KEY)
      } catch (storageError) {
        console.error('Could not clear the old local journal after saving it.', storageError)
        try {
          localStorage.setItem(LOCAL_OWNER_KEY, journalUser.id)
        } catch (ownerError) {
          console.error('Could not protect the old local journal from another account.', ownerError)
        }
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

  async function deleteAccount(userId: string) {
    const response = await fetch('/api/account', { method: 'DELETE' })
    if (!response.ok) throw new Error(await responseError(response, 'Could not delete the account.'))

    let notice = 'Your account and journal have been permanently deleted.'
    try {
      const localOwnerId = localStorage.getItem(LOCAL_OWNER_KEY)
      if (!localOwnerId || localOwnerId === userId) {
        localStorage.removeItem(STORAGE_KEY)
        localStorage.removeItem(LOCAL_OWNER_KEY)
      }
    } catch (error) {
      console.error('Could not clear the local journal after account deletion.', error)
      notice = 'Your account was deleted, but this browser could not clear its saved local journal. Clear this site’s browser data to remove that copy.'
    }

    setUser(null)
    setJournal(null)
    setLocalJournal(null)
    setImportWarning('')
    setEmail('')
    setError('')
    setNotice(notice)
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
        onImport={() => void finishFirstJournal(localJournal, user)}
        onStartFresh={() => void finishFirstJournal(initialData(), user)}
      />
    )
  }

  if (status === 'ready' && user && journal) {
    return (
      <JournalApp
        key={user.id}
        initialJournal={journal}
        user={user}
        onSignOut={signOut}
        onDeleteAccount={() => deleteAccount(user.id)}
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
                <input autoComplete="email" autoFocus maxLength={254} name="email" onChange={(event) => onEmailChange?.(event.target.value)} required type="email" value={email} />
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
