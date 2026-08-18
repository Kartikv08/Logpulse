import type { FastifyInstance } from 'fastify'
import { getRedisSub } from '../db/redis.js'

/**
 * WebSocket live-tail endpoint.
 * Connect: ws://localhost:3000/v1/live/{projectId}/tail
 *
 * The client can send a JSON filter message after connecting:
 *   { "level": "error", "service": "payment-api" }
 *
 * The server pushes log entries and alert events in real-time via Redis pub/sub.
 */
export async function liveRoute(app: FastifyInstance) {

  app.get<{ Params: { projectId: string } }>(
    '/:projectId/tail',
    { websocket: true },
    (connection, req) => {
      const socket = connection.socket
      const { projectId } = req.params
      let filters: { level?: string; service?: string } = {}

      // Each WS connection needs its own Redis subscriber
      const sub = getRedisSub().duplicate()
      let closed = false

      const channels = [`logs:${projectId}`, `alerts:${projectId}`]

      const cleanup = () => {
        if (closed) return
        closed = true
        sub.unsubscribe(...channels).catch(() => {})
        sub.quit().catch(() => {})
      }

      sub.subscribe(...channels, (err) => {
        if (err) {
          socket.send(JSON.stringify({ type: 'error', message: 'Subscribe failed' }))
          socket.close()
        }
      })

      sub.on('message', (_channel: string, raw: string) => {
        try {
          const msg = JSON.parse(raw)

          // Apply client-side filters for log messages
          if (msg.type === 'log') {
            const { level, service } = filters
            if (level && msg.data.level !== level) return
            if (service && msg.data.service !== service) return
          }

          if (socket.readyState === 1 /* OPEN */) {
            socket.send(raw)
          }
        } catch {}
      })

      // Client can send filter updates
      socket.on('message', (raw: Buffer) => {
        try {
          filters = JSON.parse(raw.toString())
          socket.send(JSON.stringify({ type: 'ack', filters }))
        } catch {}
      })

      socket.on('close', cleanup)
      socket.on('error', cleanup)

      // Send connected ack
      socket.send(JSON.stringify({
        type: 'connected',
        projectId,
        channels,
        ts: new Date().toISOString(),
      }))
    },
  )
}
