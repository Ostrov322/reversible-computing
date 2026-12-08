import { useState } from 'react';
import { CpuLab } from './components/CpuLab';
import { CircuitLab } from './components/CircuitLab';
import { AdiabaticLab } from './components/AdiabaticLab';
import { ShowcaseLab } from './components/ShowcaseLab';

type TabId = 'cpu' | 'circuits' | 'adiabatic' | 'terminal';

function getInitialTab(): TabId {
  if (typeof window === 'undefined') return 'cpu';
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param === 'terminal' || param === 'circuits' || param === 'adiabatic' || param === 'cpu') {
    return param;
  }
  return 'cpu';
}

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>(getInitialTab);
  const [cleanMode, setCleanMode] = useState<boolean>(false);

  const isCleanTerminal = activeTab === 'terminal' && cleanMode;

  return (
    <div className="app-shell">
      {!isCleanTerminal && (
        <header className="topbar">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              ⇄
            </div>
            <div>
              <div className="brand-title">Reversible Computing</div>
              <div className="brand-sub">
                PISA Mini-CPU · Toffoli Synthesizer · Adiabatic CMOS
              </div>
            </div>
          </div>

          <nav className="tabs" aria-label="Laboratory Modules">
            <button
              type="button"
              className={`tab-btn ${activeTab === 'cpu' ? 'active' : ''}`}
              onClick={() => setActiveTab('cpu')}
            >
              Reversible CPU (PISA)
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'circuits' ? 'active' : ''}`}
              onClick={() => setActiveTab('circuits')}
            >
              Circuit Synthesizer
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'adiabatic' ? 'active' : ''}`}
              onClick={() => setActiveTab('adiabatic')}
            >
              Adiabatic Energy
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'terminal' ? 'active' : ''}`}
              onClick={() => setActiveTab('terminal')}
            >
              Live Terminal
            </button>
          </nav>

          <div className="topbar-meta">
            <span className="pill ok">Bijective Core</span>
            <span className="pill info">Stage 2 · Sky130 SPICE Verified</span>
          </div>
        </header>
      )}

      <main className="main-container">
        <div style={{ display: activeTab === 'cpu' ? 'block' : 'none' }}>
          <CpuLab />
        </div>
        <div style={{ display: activeTab === 'circuits' ? 'block' : 'none' }}>
          <CircuitLab />
        </div>
        <div style={{ display: activeTab === 'adiabatic' ? 'block' : 'none' }}>
          <AdiabaticLab />
        </div>
        <div style={{ display: activeTab === 'terminal' ? 'block' : 'none' }}>
          <ShowcaseLab
            active={activeTab === 'terminal'}
            cleanMode={cleanMode}
            onToggleCleanMode={() => setCleanMode((v) => !v)}
          />
        </div>
      </main>
    </div>
  );
}
