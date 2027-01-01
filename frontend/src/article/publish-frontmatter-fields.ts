import {
  type FrontmatterFieldReadError,
  type FrontmatterFieldValue,
  readFrontmatterFields,
} from '#article/frontmatter-fields'
import type { ExportDestination } from '#lib/article-export-api'

type FrontmatterField = ExportDestination['frontmatter_fields'][number]

export type PublishFrontmatterIssue =
  | { kind: 'yaml'; line: number }
  | { kind: 'text'; label: string }
  | { kind: 'list'; label: string }

export type PublishFrontmatterRead =
  | { ok: true; values: Record<string, FrontmatterFieldValue> }
  | { ok: false; issue: PublishFrontmatterIssue }

function toPublishIssue(
  error: FrontmatterFieldReadError,
  fields: FrontmatterField[],
): PublishFrontmatterIssue {
  if (error.kind === 'yaml') return { kind: 'yaml', line: error.line }
  const field = fields.find(({ key }) => key === error.key)
  if (field === undefined) return { kind: 'yaml', line: error.line }
  return {
    kind: error.fieldType === 'list' ? 'list' : 'text',
    label: field.label,
  }
}

export function readPublishFrontmatterFields(
  source: string,
  fields: FrontmatterField[],
): PublishFrontmatterRead {
  if (fields.length === 0) return { ok: true, values: {} }
  const result = readFrontmatterFields(source, fields)
  return result.match(
    (values) => ({ ok: true, values }),
    (error) => ({ ok: false, issue: toPublishIssue(error, fields) }),
  )
}
