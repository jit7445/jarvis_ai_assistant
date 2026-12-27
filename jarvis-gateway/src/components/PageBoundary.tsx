import { Component, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';

/** One broken page shows a message instead of blanking the whole dashboard. */
export class PageBoundary extends Component<{ children: ReactNode; page: string }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: { page: string }) {
    if (previous.page !== this.props.page && this.state.failed) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="mx-auto mt-16 flex max-w-md flex-col items-center px-6 text-center">
        <TriangleAlert className="h-6 w-6 text-warn" />
        <h2 className="mt-3 text-[16px] font-semibold">This page stopped working</h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-fg-muted">
          Usually the gateway is older than the page after an update. Restart Jarvis with
          <code className="mx-1 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[12px] text-fg">scripts/dev.sh</code>
          and reload.
        </p>
        <button onClick={() => location.reload()}
                className="mt-4 h-8 rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-medium hover:bg-surface-2">
          Reload
        </button>
      </div>
    );
  }
}
