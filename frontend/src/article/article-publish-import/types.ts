export type ArticlePublishImportChoice = 'github' | 'body'

export type ArticlePublishImportChange = {
  id: string
  label: string
  kind: 'title' | 'frontmatter' | 'body'
  githubValue: string | undefined
  bodyValue: string | undefined
  conflict: boolean
}

export type ArticlePublishImportContent = {
  frontmatter: string
  body: string
  title: string | undefined
}

export type ArticlePublishImportComparison = {
  changes: ArticlePublishImportChange[]
  bodyChanges: ArticlePublishImportChange[]
  hasGithubChanges: boolean
  hasBodyChanges: boolean
  canImport: boolean
  unresolvedCount: number
  buildImport: (
    choices: Record<string, ArticlePublishImportChoice | undefined>,
  ) => ArticlePublishImportContent | undefined
}
