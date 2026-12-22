import { Component, type ErrorInfo, type ReactNode } from 'react'
import styles from './ErrorBoundary.module.css'

// One around each tab: an error while a tab renders shows here, with the rest of the window (the top bar, the other
// tabs, Settings) still working. "Reload tab" mounts the tab again from scratch.

interface Props {
  /** What failed, for the message: the tab's title. */
  name: string
  children: ReactNode
}

export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`${this.props.name} failed to render`, error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className={styles.failed} role="alert">
        <h2>{this.props.name} ran into a problem</h2>
        <p>The other tabs still work, and nothing saved was changed.</p>
        <pre>{error.message}</pre>
        <div className={styles.actions}>
          <button onClick={() => this.setState({ error: null })}>Reload tab</button>
          <button onClick={() => void navigator.clipboard.writeText(`${error.message}\n${error.stack ?? ''}`)}>Copy details</button>
        </div>
      </div>
    )
  }
}
