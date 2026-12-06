import { CommentThreadBase, type CommentThreadHooks } from "@/components/shared/CommentThreadBase"
import {
  useBugComments,
  useAddBugComment,
  useEditBugComment,
  useDeleteBugComment,
  useSetBugCommentReaction,
} from "@/hooks/useBugComments"
import type { BugComment } from "@/types/bug.types"

const bugCommentHooks: CommentThreadHooks<BugComment> = {
  useComments: useBugComments,
  useAdd: useAddBugComment,
  useEdit: useEditBugComment,
  useDelete: useDeleteBugComment,
  useSetReaction: useSetBugCommentReaction,
}

// canModerate: deleting anyone else's comment is the project's team lead's call,
// which is what the server checks on DELETE .../comments/:commentId. The parent
// already knows the project, so it says so.
export function CommentThread({
  bugId,
  canModerate,
}: {
  bugId: string
  canModerate: boolean
}) {
  return (
    <CommentThreadBase
      hooks={bugCommentHooks}
      subjectId={bugId}
      typingChannel={`bug:${bugId}`}
      canModerate={canModerate}
    />
  )
}
