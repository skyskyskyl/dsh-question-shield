import Schema from '@deepseek-ai/schemastery'

export interface Config {
  enableQuestionShield?: boolean
  strictReadOnlyOnQuestion?: boolean
  guardUnsolicitedFileCreate?: boolean
  allowCreatePatterns?: string[]
  extraWriteTools?: string[]
  customQuestionPatterns?: string[]
  customDirectivePatterns?: string[]
}

export type ResolvedConfig = Required<Config>

export const Config: Schema<Config> = Schema.object({
  enableQuestionShield: Schema.boolean().default(true),
  strictReadOnlyOnQuestion: Schema.boolean().default(true),
  guardUnsolicitedFileCreate: Schema.boolean().default(true),
  allowCreatePatterns: Schema.array(Schema.string()).default([]),
  extraWriteTools: Schema.array(Schema.string()).default([]),
  customQuestionPatterns: Schema.array(Schema.string()).default([]),
  customDirectivePatterns: Schema.array(Schema.string()).default([]),
})

export const resolveConfig = (c: Config = {}): ResolvedConfig => ({
  enableQuestionShield: c.enableQuestionShield ?? true,
  strictReadOnlyOnQuestion: c.strictReadOnlyOnQuestion ?? true,
  guardUnsolicitedFileCreate: c.guardUnsolicitedFileCreate ?? true,
  allowCreatePatterns: c.allowCreatePatterns ?? [],
  extraWriteTools: c.extraWriteTools ?? [],
  customQuestionPatterns: c.customQuestionPatterns ?? [],
  customDirectivePatterns: c.customDirectivePatterns ?? [],
})
