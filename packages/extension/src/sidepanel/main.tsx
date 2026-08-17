import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import '@slip/shared/design/tokens.css';
import '../ui/ui.css';
import './styles.css';

/**
 * Side panel entry point.
 *
 * Everything here exists to make failure *visible*. A panel that throws while
 * booting renders as an empty black void: no error text, no console the user
 * would think to open, nothing to distinguish it from a broken extension.
 * That cost two rounds of debugging on this project, so the panel now reports
 * its own failures in its own UI.
 */

/** Paint an error into the panel itself, since a black void tells no one anything. */
function showFatal(label: string, detail: unknown): void {
  const message =
    detail instanceof Error ? `${detail.message}\n\n${detail.stack ?? ''}` : String(detail);

  const root = document.getElementById('root');
  if (!root) return;

  root.innerHTML = '';

  const main = document.createElement('main');
  main.className = 'slip';

  const heading = document.createElement('h1');
  heading.textContent = 'Slip hit an error';

  const context = document.createElement('p');
  context.className = 'muted';
  context.textContent = `${label}. The details below are what to send when reporting this.`;

  const pre = document.createElement('pre');
  pre.className = 'fatal';
  pre.textContent = message;

  main.append(heading, context, pre);
  root.append(main);
}

// Catch throws that escape React entirely — including from module evaluation
// of anything imported after this point.
window.addEventListener('error', (event) => {
  showFatal('An uncaught error stopped the panel', event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  showFatal('An unhandled promise rejection stopped the panel', event.reason);
});

/** Catches render-time throws, which the window handlers never see. */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[slip] side panel render failed', error, info.componentStack);
  }

  override render() {
    if (this.state.error) {
      return (
        <main className="slip">
          <h1>Slip hit an error</h1>
          <p className="muted">The panel failed while rendering.</p>
          <pre className="fatal">
            {this.state.error.message}
            {'\n\n'}
            {this.state.error.stack}
          </pre>
        </main>
      );
    }
    return this.props.children;
  }
}

try {
  const container = document.getElementById('root');
  if (!container) throw new Error('Side panel root element is missing from index.html');

  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
} catch (e) {
  showFatal('The panel could not start', e);
}
