import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { CommentThread } from './CommentThread';

describe('CommentThread Accessibility', () => {
  it('renders edit and delete buttons with discernible accessible names', () => {
    const comments = [
      {
        id: '1',
        bugId: 'bug-1',
        userId: 'user-1',
        userName: 'Test User',
        content: 'Test comment',
        createdAt: new Date().toISOString(),
      },
    ];

    render(
      <CommentThread
        comments={comments}
        currentUserId="user-1"
        onEditComment={vi.fn()}
        onDeleteComment={vi.fn()}
      />
    );

    const editButton = screen.getByRole('button', { name: /edit/i });
    const deleteButton = screen.getByRole('button', { name: /delete/i });

    expect(editButton).toBeInTheDocument();
    expect(deleteButton).toBeInTheDocument();
  });
});
