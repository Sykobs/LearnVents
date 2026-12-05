import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const panels = {
  patient: { title: 'Patient settings', description: 'Lung mechanics, effort and circuit', width: 640 },
  controls: { title: 'Ventilator settings', description: 'Mode, timing and breath delivery', width: 540 },
  ventilator: { title: 'Ventilator waveforms', description: 'Pressure, flow, volume and capnography', width: 850 },
  monitor: { title: 'Patient monitor', description: 'Vitals, trends and blood gases', width: 620 },
  alarms: { title: 'Alarm settings', width: 740 },
};

type PanelId = keyof typeof panels;
type SandboxPanelId = Exclude<PanelId, 'alarms'>;
type PanelWindow = { window: Window; root: HTMLElement; stopWatching: () => void };
type Windows = Partial<Record<PanelId, PanelWindow>>;
const panelIds = ['patient', 'controls', 'ventilator', 'monitor'] as const;

export function useSandboxWindows() {
  const active = useRef<Windows>({});
  const [windows, setWindows] = useState<Windows>({});
  const [settings, setSettings] = useState<'patient' | 'controls' | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const closeAll = () => {
      for (const panel of Object.values(active.current)) {
        panel.stopWatching();
        panel.window.close();
      }
      active.current = {};
    };
    window.addEventListener('pagehide', closeAll);
    return () => {
      window.removeEventListener('pagehide', closeAll);
      closeAll();
    };
  }, []);

  const showHere = (id: PanelId) => {
    if (id === 'patient' || id === 'controls') setSettings(id);
  };

  const dock = (id: PanelId, popup: Window, close: boolean) => {
    if (active.current[id]?.window !== popup) return;
    active.current[id].stopWatching();
    const remaining = { ...active.current };
    delete remaining[id];
    active.current = remaining;
    showHere(id);
    setWindows(remaining);
    if (close) {
      popup.close();
      window.focus();
    }
  };

  const open = (id: PanelId, source = window) => {
    const current = active.current[id];
    if (current && !current.window.closed) {
      current.window.focus();
      return true;
    }
    if (current) dock(id, current.window, false);
    const { title, width } = panels[id];
    const popup = source.open('', '_blank', `popup,width=${width},height=850`);
    if (!popup) {
      if (id === 'alarms') return false;
      showHere(id);
      setNotice(`The browser blocked the ${title.toLowerCase()} window. This panel is available in the Sandbox.`);
      return false;
    }
    const doc = popup.document;
    doc.title = title + (id === 'alarms' ? ' · LearnVents' : ' · LearnVents Sandbox');
    doc.documentElement.lang = document.documentElement.lang || 'en';
    const base = doc.createElement('base');
    base.href = document.baseURI;
    doc.head.append(base);
    for (const style of document.querySelectorAll('link[rel="stylesheet"], style')) {
      doc.head.append(style.cloneNode(true));
    }
    doc.body.className = 'sandbox-popout';
    const root = doc.createElement('div');
    doc.body.append(root);
    const onClose = () => dock(id, popup, false);
    popup.addEventListener('pagehide', onClose, { once: true });
    const next = { ...active.current, [id]: { window: popup, root,
      stopWatching: () => popup.removeEventListener('pagehide', onClose) } };
    active.current = next;
    setWindows(next);
    setNotice('');
    return true;
  };

  return { windows, settings, notice, open, dock, setSettings };
}

export type SandboxWindows = ReturnType<typeof useSandboxWindows>;

export function SandboxPanels({ manager, content, transport }: {
  manager: SandboxWindows;
  content: Record<SandboxPanelId, ReactNode>;
  transport: ReactNode;
}) {
  const { windows, settings, notice, open, dock, setSettings } = manager;
  const renderPanel = (id: SandboxPanelId) => {
    const target = windows[id];
    if (!target) return content[id];
    return createPortal(<main className="sandbox-floating-panel">
      <header className="sandbox-floating-header">
        <h1>{panels[id].title}</h1>
        <button className="button button-secondary" type="button" onClick={() => dock(id, target.window, true)}>Return to Sandbox</button>
      </header>
      {id === 'ventilator' ? transport : null}
      {content[id]}
    </main>, target.root, id);
  };

  return <>
    <section className="sandbox-launcher" aria-label="Sandbox panels">
      {panelIds.map((id) => {
        const detached = windows[id];
        const inlineSettings = id === 'patient' || id === 'controls';
        return <div className="sandbox-launch-card" data-panel={id} key={id}>
          <h2>{panels[id].title}</h2>
          <p>{panels[id].description}</p>
          <div className="sandbox-launch-actions">
            <button className="button button-secondary" type="button" onClick={() => open(id)}
              aria-label={(detached ? 'Focus ' : 'Pop out ') + panels[id].title.toLowerCase()}>
              {detached ? 'Focus window' : 'Pop out ↗'}
            </button>
            {detached ? <button className="button button-secondary" type="button"
              aria-label={'Return ' + panels[id].title.toLowerCase() + ' here'} onClick={() => dock(id, detached.window, true)}>Return here</button>
              : inlineSettings ? <button className="button button-secondary" type="button"
                aria-expanded={settings === id} onClick={() => setSettings(settings === id ? null : id)}>
                {settings === id ? 'Hide' : 'Show here'}
              </button> : null}
          </div>
        </div>;
      })}
    </section>
    {notice ? <p className="regional-note sandbox-popout-notice" role="status">{notice}</p> : null}
    {(['patient', 'controls'] as const).map((id) => <Fragment key={id}>
      {windows[id] ? renderPanel(id) : settings === id ? <div className="sandbox-inline-settings">{renderPanel(id)}</div> : null}
    </Fragment>)}
    <div className="sandbox-displays">
      {(['ventilator', 'monitor'] as const).map((id) => <section className="sandbox-display" key={id} aria-label={panels[id].title}>
        {windows[id] ? <div className="sandbox-detached-card">
          <h2>{panels[id].title}</h2>
          <p>Open in a separate window.</p>
          <button className="button button-secondary" type="button" onClick={() => open(id)}>Focus {panels[id].title.toLowerCase()}</button>
        </div> : null}
        {renderPanel(id)}
      </section>)}
    </div>
  </>;
}
