import { useState } from 'react'

import type {
  ArticleEditorContext,
  ArticleEditorViewProps,
} from '#components/article-editor-types'
import { ArticlePublicationFailureBanner } from '#components/article-publication-failure-banner'
import type { SyncState } from '#lib/sync-client'

export function useArticleEditorBanners({
  bodyPanelSelected,
  context,
  mobile,
  publicationFailure,
  publicationStatus,
  publish,
  syncStatus,
}: {
  bodyPanelSelected: boolean
  context: ArticleEditorContext | undefined
  mobile: boolean
  publicationFailure: ArticleEditorViewProps['publicationFailure']
  publicationStatus: ArticleEditorViewProps['publicationStatus']
  publish: ArticleEditorViewProps['publish']
  syncStatus: SyncState | undefined
}) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const failureBanner =
    publicationStatus === 'failed' &&
    publicationFailure !== undefined &&
    publish?.available === true ? (
      <ArticlePublicationFailureBanner
        failure={publicationFailure}
        mobile={mobile}
        onOpenPublish={publish.onOpen}
      />
    ) : null
  // The notice portals into this slot, so that moving the slot keeps its state.
  const noticeSlot = (
    <div
      className="empty:hidden"
      hidden={mobile && !bodyPanelSelected}
      ref={setSlot}
    />
  )

  return {
    aboveBody: mobile ? undefined : (
      <>
        {failureBanner}
        {noticeSlot}
      </>
    ),
    belowHeader: mobile ? (
      <>
        {bodyPanelSelected ? failureBanner : null}
        {noticeSlot}
      </>
    ) : null,
    // Unmounted while publishing, so that it reads the destination again on return.
    notice:
      publish?.active === false && context
        ? publish.notice?.({
            ...context,
            syncStatus,
            slot,
            onOpenPublish: publish.onOpen,
          })
        : null,
  }
}
