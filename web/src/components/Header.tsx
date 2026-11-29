import type { Actor, ScenarioId, ScenarioSummary } from '../api/types';
import { USE_MOCKS } from '../api/client';
import { MODE_LABEL } from '../format';

interface Props {
  scenarios: ScenarioSummary[];
  scenariosError: string | null;
  selected: ScenarioId | null;
  onSelect: (id: ScenarioId) => void;
  actor: Actor | null;
  onStartWalkthrough: () => void;
}

const SCENARIO_HELP: Record<string, string> = {
  'balanced-crews': 'Verified homes are spread across three crews, making the revision comparison clearer.',
  'one-crew-dominates': 'One crew installed most verified rev C homes, making it hard to separate design from installation.',
};

export default function Header({ scenarios, scenariosError, selected, onSelect, actor, onStartWalkthrough }: Props) {
  return (
    <header className="header">
      <div className="header-row">
        <div className="breadcrumb">Wall-panel leaks <span>/</span> WP-210 wet-area wall panel</div>
        <span className="pill pill-synthetic" data-testid="synthetic-label">Synthetic data</span>
        {USE_MOCKS && <span className="pill pill-warn" data-testid="mock-label">Mock API</span>}
        <span className="session-item mode" data-testid="session-mode" title={`Agent: ${actor?.agent ?? 'agent:leak-investigator'}`}>
          <span className="lock" aria-hidden>●</span> {MODE_LABEL[actor?.mode ?? 'read_only_investigation']}
        </span>
      </div>
      {scenarios.length > 0 && (
        <div className="header-row scenario-row" data-testid="scenario-switcher">
          <span className="scenario-label" id="demo-scenario-label">Demo scenario</span>
          <div className="scenario-options" role="radiogroup" aria-labelledby="demo-scenario-label" aria-describedby={selected ? "demo-scenario-help" : undefined}>
            {scenarios.map((s, index) => (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={s.id === selected}
                tabIndex={s.id === selected || (!selected && index === 0) ? 0 : -1}
                className="scenario-option"
                data-testid={`scenario-option-${s.id}`}
                onClick={() => onSelect(s.id)}
                onKeyDown={(event) => {
                  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
                  if (step === undefined) return;
                  event.preventDefault();
                  const next = (index + step + scenarios.length) % scenarios.length;
                  onSelect(scenarios[next].id);
                  event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
                }}
              >{s.name}</button>
            ))}
          </div>
          {selected && <p className="so-help" id="demo-scenario-help">{SCENARIO_HELP[selected]}</p>}
          <button type="button" className="btn btn-ghost walkthrough-start" onClick={onStartWalkthrough}>Start walkthrough</button>
        </div>
      )}
      {scenariosError && <p className="header-row error-text" role="alert">Could not load scenarios: {scenariosError}</p>}
    </header>
  );
}
