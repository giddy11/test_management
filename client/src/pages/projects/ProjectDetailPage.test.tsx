import { describe, it, expect, vi } from 'vitest';

// Mock ResizeObserver for Radix/shadcn components
class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverMock);
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '@/contexts/AuthContext';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ProjectDetailPage from './ProjectDetailPage';

describe('ProjectDetailPage accessibility', () => {
  it('should have accessible text or aria-label on the copy project ID button', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    
    // Seed query cache with project data
    queryClient.setQueryData(['project', '8acb3ff6-7883-4c2b-927b-9bfaf4dc8ee2'], {
      id: '8acb3ff6-7883-4c2b-927b-9bfaf4dc8ee2',
      name: 'Test Project',
      description: 'Test description',
    });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/projects/8acb3ff6-7883-4c2b-927b-9bfaf4dc8ee2']}>
            <Routes>
              <Route path="/projects/:id" element={<ProjectDetailPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    );

    // Wait for buttons to appear
    const buttons = await screen.findAllByRole('button');
    const copyButton = buttons.find(btn => btn.querySelector('svg'));
    
    expect(copyButton).toBeDefined();
    expect(copyButton?.getAttribute('aria-label')).toBeTruthy();
  });
});
