import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router'

import { App } from '#App'

const rootRoute = createRootRoute({ component: App })
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
})
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
})
const articleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/articles/$articleId',
})
const exportRoute = createRoute({
  getParentRoute: () => articleRoute,
  path: 'export',
})
const routeTree = rootRoute.addChildren([
  indexRoute,
  settingsRoute,
  articleRoute.addChildren([exportRoute]),
])

export function createAppRouter(
  history: RouterHistory = createBrowserHistory(),
) {
  return createRouter({ history, routeTree })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}
