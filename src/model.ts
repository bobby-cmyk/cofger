export type CoffeeBean = {
  id: string
  name: string
  roaster: string
  origin: string
  process: string
  elevation: string
  varietals: string[]
  notes: string[]
  farm: string
  remarks: string
  price: number
  weightG: number
  remainingG: number
  finished: boolean
  roastLevel: string
  storage: string
  purchasedAt: string
  color: string
  addedAt?: string
}

export type WaterProduct = {
  id: string
  name: string
  addedAt?: string
}

export type Recipe = {
  id: string
  name: string
  method: string
  description: string
  instructions: string[]
  addedAt?: string
}

export type EquipmentItem = {
  id: string
  type: string
  name: string
  price?: number
  purchasedAt?: string
  addedAt?: string
}

export type EquipmentProfile = {
  id: string
  name: string
  equipmentIds: string[]
  addedAt?: string
}

export type Brew = {
  id: string
  brewedAt: string
  beanId: string
  waterId: string
  recipeId: string
  profileId: string
  beansG: number
  waterG: number
  temperatureC: number
  drawdownSeconds: number
  grindSize: number | null
  notes: string[]
  comments: string
  rating: number
  nextSteps: string
}

export type TemperatureUnit = 'C' | 'F'

export type AppData = {
  currency: string
  displayName: string
  temperatureUnit: TemperatureUnit
  beans: CoffeeBean[]
  waters: WaterProduct[]
  recipes: Recipe[]
  equipment: EquipmentItem[]
  profiles: EquipmentProfile[]
  brews: Brew[]
  lastUsedRecipeId: string
  lastUsedProfileId: string
  lastUsedBeanId: string
  lastUsedWaterId: string
}

export function initialData(): AppData {
  return {
    currency: 'SGD',
    displayName: '',
    temperatureUnit: 'C',
    beans: [],
    waters: [],
    recipes: [],
    equipment: [],
    profiles: [],
    brews: [],
    lastUsedRecipeId: '',
    lastUsedProfileId: '',
    lastUsedBeanId: '',
    lastUsedWaterId: '',
  }
}
