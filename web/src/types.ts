export type Role = 'word' | 'prep' | 'pron' | 'article'
export interface Gap { role: Role; answers: string[]; near?: string[] }
export type Token = string | Gap
export interface Sentence { id: string; kind: 'word' | 'aux'; tokens: Token[]; hint: string; ru: string }

export interface Unit {
  id: string; head: string; pos: 'noun' | 'verb' | 'adj' | 'adv' | 'phrase'; ru: string
  pick: string            // короткий перевод для выбора из четырёх
  formsLine: string | null; gov: string | null; parts: string | null
  explain: string; mnemonic: string | null; context: string | null
  examples: { de: string; ru: string }[]
  distractors: string[]; forms: string[]; syn: string[]
  sentences: Sentence[]
  image: { src: string; credit: string; url: string } | null
  version: string
}

export interface Item {
  id: string; type: 'intro' | 'recall' | 'recognize' | 'aux'; unit: string
  sentences?: string[]
  check?: boolean      // проверка слова, про которое сказали «я это уже знаю»
  practice?: boolean
  fresh?: boolean
  again?: boolean      // повторное знакомство после проваленной проверки
  attempt?: number
}

export type Outcome =
  | 'correct' | 'helped' | 'typo' | 'form' | 'gov' | 'wrong' | 'gaveup' | 'learned' | 'known'

export interface AnswerEvent {
  id: string; session_id: string; item_id: string; type: Item['type']; unit_id: string
  sentence_id: string | null; attempt: number; shown_at: string; answered_at: string; duration_ms: number
  outcome: Outcome; passed: boolean; given: string | null; expected: string | null
  detail: unknown; content_version: string | null
}

export interface Session {
  id: string; kind: 'daily' | 'extra'; day: string; done: boolean
  items: Item[]; spares: Item[][]; events: AnswerEvent[]
  typos: Record<string, string>
  units: Record<string, Unit>
}

export interface Home {
  streak: number; best: number; doneToday: boolean; words: number; left: number; more?: boolean
}

export type Level = 'fog' | 'haze' | 'clear'
export interface WordRow { id: string; head: string; ru: string; level: Level; check: boolean }
export interface State { home: Home; session: Session }
