// The collab process: `npm run collab`. Serves live report documents over WebSocket.
import { config } from './config.js'
import { db } from './db.js'
import { createCollabServer } from './live-documents/collab.js'

const server = createCollabServer({ port: config.collabPort })
await server.listen()
console.log(`REDESY collab service listening on port ${server.address.port}`)

let stopping = false
const stop = async (signal) => {
  if (stopping) return
  stopping = true
  console.log(`${signal} received: storing open documents and stopping the collab service`)
  try {
    await server.destroy()
    await db.end()
    process.exit(0)
  } catch (error) {
    console.error('Collab service did not stop cleanly:', error)
    process.exit(1)
  }
}
process.on('SIGTERM', () => stop('SIGTERM'))
process.on('SIGINT', () => stop('SIGINT'))
