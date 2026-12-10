import { createFileRoute } from '@tanstack/react-router'

/** Feishu event subscription + card callback URL: {APP_URL}/api/feishu/webhook */
export const Route = createFileRoute('/api/feishu/webhook')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleFeishuWebhook } = await import('#/server/webhook')
        return handleFeishuWebhook(request)
      },
    },
  },
})
