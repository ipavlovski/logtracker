import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { LogsApi } from './api.ts'
import { createServer } from './server.ts'

// Entry point: Claude Desktop runs this over stdio. LOGTRACKER_PORT picks the app: 3012 Logtracker, 3013 LogtrackerDev.

const port = Number(process.env.LOGTRACKER_PORT) || 3012
await createServer(new LogsApi(`http://127.0.0.1:${port}/api/logs`)).connect(new StdioServerTransport())
