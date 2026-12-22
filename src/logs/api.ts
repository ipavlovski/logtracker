import { api as app, unwrap } from '../api.ts'

// The Logs tab's part of the API (/api/logs).
export const api = app.logs
export { unwrap }
