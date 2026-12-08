import { useState } from 'react';
import { CpuLab } from './components/CpuLab';
import { CircuitLab } from './components/CircuitLab';
import { AdiabaticLab } from './components/AdiabaticLab';

type TabId = 'cpu' | 'circuits' | 'adiabatic';

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('cpu');

  return (
    <div className="app-shell">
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
        </nav>

        <div className="topbar-meta">
          <span className="pill ok">Bijective Core</span>
          <span className="pill info">Stage 2 · Sky130 SPICE Verified</span>
        </div>
      </header>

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
      </main>
    </div>
  );
}
