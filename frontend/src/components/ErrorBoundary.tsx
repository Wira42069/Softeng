import { Component, type ErrorInfo, type ReactNode } from 'react'

interface ErrorBoundaryProps {
  /** Shown in the message, e.g. "The editor". */
  label: string
  /** When this changes (a different draft, say) the boundary tries again. */
  resetKey?: string | null
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

// A render error in the editor or a side panel shows a message here instead of blanking the whole
// app. The draft itself is unaffected: nothing is saved from a view that failed to draw.
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`${this.props.label} failed to draw`, error, info.componentStack)
  }

  componentDidUpdate(prev: ErrorBoundaryProps) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <section className="workspace-panel fd-error" role="alert">
        <h2>{this.props.label} hit a problem.</h2>
        <p>Your draft is safe: what was already saved has not changed. Try again, or reload the page.</p>
        <pre>{this.state.error.message}</pre>
        <button type="button" className="soft-button" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </section>
    )
  }
}
