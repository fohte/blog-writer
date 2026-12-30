import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { BLOCK_EXTERNAL_REQUESTS_ARGS } from '@fohte/storybook-addon/vitest-plugin'
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig, mergeConfig } from 'vitest/config'
import type { BrowserCommand } from 'vitest/node'

import viteConfig from './vite.config'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const tapBodyElement: BrowserCommand<[selector: string]> = async (
  context,
  selector,
) => {
  if (context.provider.name === 'playwright') {
    await context.iframe.locator(selector).first().tap()
  }
}
const getWidgetDropFixturePaths: BrowserCommand = () => ({
  image: path.join(dirname, 'src/editor/__tests__/fixtures/drop-image.svg'),
  text: path.join(dirname, 'src/editor/__tests__/fixtures/drop-text.txt'),
})

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      browser: {
        commands: { getWidgetDropFixturePaths, tapBodyElement },
      },
      exclude: [
        'src/article/move-conflicts.test-support.test.ts',
        'src/outline/move-history.test-support.test.ts',
        'src/outline/body-menu-editor.test-support.test.tsx',
        'src/editor/__tests__/markdown-editor-setup.test.tsx',
        'src/test-support/browser.test-support.test.ts',
      ],
      projects: [
        {
          extends: true,
          test: {
            name: 'unit',
            exclude: [
              '**/node_modules/**',
              '**/dist/**',
              '**/*.browser.test.tsx',
              'src/article/move-conflicts.test-support.test.ts',
              'src/outline/move-history.test-support.test.ts',
              'src/outline/body-menu-editor.test-support.test.tsx',
              'src/editor/__tests__/markdown-editor-setup.test.tsx',
              'src/test-support/browser.test-support.test.ts',
            ],
          },
        },
        {
          extends: true,
          test: {
            name: 'browser-unit',
            include: ['src/**/*.browser.test.tsx'],
            exclude: [
              'src/**/*.ime.browser.test.tsx',
              'src/editor/markdown-editor.ime-ios.browser.test.tsx',
              'src/editor/markdown-editor.ime-android.browser.test.tsx',
              'src/outline/outline-touch-interactions.browser.test.tsx',
              'src/editor/markdown-block-widget-cdp-drop.browser.test.tsx',
            ],
            browser: {
              enabled: true,
              provider: playwright({
                launchOptions: { args: [...BLOCK_EXTERNAL_REQUESTS_ARGS] },
              }),
              headless: true,
              instances: [{ browser: 'chromium' }],
            },
          },
        },
        {
          extends: true,
          test: {
            name: 'browser-unit-webkit',
            include: ['src/**/*.browser.test.tsx'],
            exclude: [
              'src/**/*.ime.browser.test.tsx',
              'src/editor/markdown-editor.ime-ios.browser.test.tsx',
              'src/editor/markdown-editor.ime-android.browser.test.tsx',
              'src/outline/outline-touch-interactions.browser.test.tsx',
              'src/editor/markdown-block-widget-cdp-drop.browser.test.tsx',
            ],
            browser: {
              enabled: true,
              provider: playwright(),
              headless: true,
              instances: [{ browser: 'webkit' }],
            },
          },
        },
        {
          extends: true,
          test: {
            name: 'browser-cdp-chromium',
            include: [
              'src/editor/markdown-block-widget-cdp-drop.browser.test.tsx',
            ],
            browser: {
              enabled: true,
              api: { allowWrite: true, allowExec: true },
              provider: playwright({
                launchOptions: { args: [...BLOCK_EXTERNAL_REQUESTS_ARGS] },
              }),
              headless: true,
              instances: [{ browser: 'chromium' }],
            },
          },
        },
        {
          extends: true,
          test: {
            name: 'browser-touch-chromium',
            include: [
              'src/outline/outline-touch-interactions.browser.test.tsx',
            ],
            browser: {
              enabled: true,
              provider: playwright({
                launchOptions: { args: [...BLOCK_EXTERNAL_REQUESTS_ARGS] },
                contextOptions: { hasTouch: true },
              }),
              headless: true,
              instances: [{ browser: 'chromium' }],
            },
          },
        },
        {
          extends: true,
          test: {
            name: 'browser-touch-webkit',
            include: [
              'src/outline/outline-touch-interactions.browser.test.tsx',
            ],
            browser: {
              enabled: true,
              provider: playwright({ contextOptions: { hasTouch: true } }),
              headless: true,
              instances: [{ browser: 'webkit' }],
            },
          },
        },
        {
          extends: true,
          test: {
            name: 'browser-ime-chromium',
            include: ['src/editor/markdown-editor.ime.browser.test.tsx'],
            browser: {
              enabled: true,
              api: { allowWrite: true, allowExec: true },
              provider: playwright({
                launchOptions: { args: [...BLOCK_EXTERNAL_REQUESTS_ARGS] },
              }),
              headless: true,
              instances: [{ browser: 'chromium' }],
            },
          },
        },
        {
          extends: true,
          test: {
            name: 'browser-ime-webkit',
            include: ['src/editor/markdown-editor.ime.browser.test.tsx'],
            browser: {
              enabled: true,
              provider: playwright(),
              headless: true,
              instances: [{ browser: 'webkit' }],
            },
          },
        },
        {
          extends: true,
          test: {
            name: 'browser-ime-ios-webkit',
            include: ['src/editor/markdown-editor.ime-ios.browser.test.tsx'],
            browser: {
              enabled: true,
              provider: playwright({
                contextOptions: {
                  hasTouch: true,
                  userAgent:
                    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
                },
              }),
              headless: true,
              instances: [
                { browser: 'webkit', viewport: { width: 390, height: 660 } },
              ],
            },
          },
        },
        {
          extends: true,
          test: {
            name: 'browser-ime-android-chromium',
            include: [
              'src/editor/markdown-editor.ime-android.browser.test.tsx',
            ],
            browser: {
              enabled: true,
              api: { allowWrite: true, allowExec: true },
              provider: playwright({
                launchOptions: { args: [...BLOCK_EXTERNAL_REQUESTS_ARGS] },
                contextOptions: {
                  hasTouch: true,
                  userAgent:
                    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
                },
              }),
              headless: true,
              instances: [
                { browser: 'chromium', viewport: { width: 390, height: 660 } },
              ],
            },
          },
        },
        {
          extends: true,
          plugins: [
            storybookTest({ configDir: path.join(dirname, '.storybook') }),
          ],
          test: {
            name: 'storybook',
            browser: {
              enabled: true,
              provider: playwright({
                launchOptions: { args: [...BLOCK_EXTERNAL_REQUESTS_ARGS] },
              }),
              headless: true,
              instances: [{ browser: 'chromium' }],
            },
            setupFiles: ['./.storybook/vitest.setup.ts'],
          },
        },
      ],
    },
  }),
)
