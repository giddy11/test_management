import { CommentThreadBase, type CommentThreadHooks } from "@/components/shared/CommentThreadBase"
import {
  useFeatureRequestComments,
  useAddFeatureRequestComment,
  useEditFeatureRequestComment,
  useDeleteFeatureRequestComment,
  useSetFeatureRequestCommentReaction,
} from "@/hooks/useFeatureRequestComments"
import type { FeatureRequestComment } from "@/types/featureRequest.types"

const featureRequestCommentHooks: CommentThreadHooks<FeatureRequestComment> = {
  useComments: useFeatureRequestComments,
  useAdd: useAddFeatureRequestComment,
  useEdit: useEditFeatureRequestComment,
  useDelete: useDeleteFeatureRequestComment,
  useSetReaction: useSetFeatureRequestCommentReaction,
}

// canModerate: deleting anyone else's comment is the project's team lead's call,
// which is what the server checks on DELETE .../comments/:commentId. The parent
// already knows the project, so it says so.
export function CommentThread({
  requestId,
  canModerate,
}: {
  requestId: string
  canModerate: boolean
}) {
  return (
    <CommentThreadBase
      hooks={featureRequestCommentHooks}
      subjectId={requestId}
      typingChannel={`feature-request:${requestId}`}
      canModerate={canModerate}
    />
  )
}
