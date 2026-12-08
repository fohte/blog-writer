import type { Meta, StoryObj } from '@storybook/react-vite'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { http, HttpResponse } from 'msw'
import { useState } from 'react'

import { createAppRouter } from '#app-router'

function AppStory() {
  const [router] = useState(() =>
    createAppRouter(createMemoryHistory({ initialEntries: ['/'] })),
  )
  return <RouterProvider router={router} />
}

const meta = {
  component: AppStory,
} satisfies Meta<typeof AppStory>

export default meta

type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: 'the page shows the empty article list',
  parameters: {
    msw: {
      handlers: [
        http.get('/api/export/destinations', () =>
          HttpResponse.json(
            { error: 'Export is not configured.' },
            { status: 503 },
          ),
        ),
        http.get('/api/file-sync/configuration', () =>
          HttpResponse.json({ enabled: false, directory: null }),
        ),
      ],
    },
  },
}
