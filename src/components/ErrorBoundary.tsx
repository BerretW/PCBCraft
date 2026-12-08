import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected application error' };
  }

  componentDidCatch(error: Error): void {
    console.error('EAGLE Cloud EDA ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen bg-[#181B20] text-[#E6E9EF] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#22262E] border border-[#343B47] rounded-lg p-6 space-y-4">
            <div className="flex items-center gap-3 text-amber-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="font-display text-base font-semibold">Chyba pracovního prostředí EAGLE</h2>
            </div>
            <p className="text-sm text-[#A9B2C1] font-mono-cad break-words max-h-40 overflow-y-auto bg-[#16191E] p-3 rounded border border-[#2C323D]">
              {this.state.message}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#2E7DDF] hover:bg-[#3A8BEE] text-white rounded transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Obnovit aplikaci
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
