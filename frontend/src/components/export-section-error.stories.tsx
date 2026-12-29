import type { Meta, StoryObj } from '@storybook/react-vite'

import { ExportSectionError } from '#components/export-section-error'

const meta = {
  component: ExportSectionError,
  args: {
    message: 'The export service is unavailable.',
  },
} satisfies Meta<typeof ExportSectionError>

export default meta
type Story = StoryObj<typeof meta>

export const ShowsTheErrorMessage: Story = {
  name: 'the export section explains why it could not load',
}
