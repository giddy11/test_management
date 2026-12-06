import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { BugComment } from "@/types/bug.types"
import { CommentThread } from "./CommentThread"

// The thread gets its comments and the signed-in user through hooks; stand them
// in, so what is under test is only what the thread renders for them.
const state = vi.hoisted(() => ({ comments: [] as BugComment[], userId: "user-1" }))

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: state.userId, name: "Test User" } }),
}))
vi.mock("@/hooks/useBugComments", () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false })
  return {
    useBugComments: () => ({ data: state.comments, isLoading: false, isError: false }),
    useAddBugComment: mutation,
    useEditBugComment: mutation,
    useDeleteBugComment: mutation,
    useSetBugCommentReaction: mutation,
  }
})
// These open a socket / need a provider the thread's own behaviour doesn't depend on.
vi.mock("@/hooks/useTypingIndicator", () => ({
  useTypingIndicator: () => ({ typingUsers: [], notifyTyping: vi.fn() }),
}))
vi.mock("@/hooks/useUsers", () => ({ useUsers: () => ({ data: { data: [] } }) }))
vi.mock("@/components/shared/PresenceDot", () => ({ PresenceDot: () => null }))

const comment = (overrides: Partial<BugComment> = {}): BugComment => ({
  id: "comment-1",
  bugId: "bug-1",
  parentId: null,
  author: { id: "user-1", name: "Test User" },
  body: "Test comment",
  editedAt: null,
  reactions: { likeCount: 0, dislikeCount: 0, myReaction: null },
  mentions: [],
  createdAt: "2026-12-06T10:00:00.000Z",
  ...overrides,
})

const someoneElses = comment({ author: { id: "other-1", name: "Someone Else" } })

describe("CommentThread", () => {
  beforeEach(() => {
    state.comments = []
    state.userId = "user-1"
  })

  // The two controls are icon-only, so their accessible name is the only thing a
  // screen reader has to go on (WCAG 4.1.2).
  it("names the edit and delete buttons on your own comment", () => {
    state.comments = [comment()]
    render(<CommentThread bugId="bug-1" canModerate={false} />)

    // getByRole throws when there is no button with exactly this name.
    expect(screen.getByRole("button", { name: "Edit comment" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Delete comment" })).toBeTruthy()
  })

  it("lets a moderator delete someone else's comment, but not edit it", () => {
    state.comments = [someoneElses]
    render(<CommentThread bugId="bug-1" canModerate />)

    expect(screen.getByRole("button", { name: "Delete comment" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Edit comment" })).toBeNull()
  })

  it("offers neither on someone else's comment to a member who doesn't moderate", () => {
    state.comments = [someoneElses]
    render(<CommentThread bugId="bug-1" canModerate={false} />)

    expect(screen.queryByRole("button", { name: "Edit comment" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Delete comment" })).toBeNull()
  })
})
