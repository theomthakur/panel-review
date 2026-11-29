import type { Actor, ScenarioId, ScenarioSummary } from '../api/types';
import { USE_MOCKS } from '../api/client';
import { MODE_LABEL } from '../format';

interface Props {
  scenarios: ScenarioSummary[];
  scenariosError: string | null;
  selected: ScenarioId | null;
  onSelect: (id: ScenarioId) => void;
  actor: Actor | null;
}

// One plain sentence per demo scenario; the server's longer description stays as a tooltip.
const SCENARIO_HELP: Record<string, string> = {
  'balanced-crews': 'Verified homes are spread across three crews, so rev C can be compared fairly.',
  'one-crew-dominates': 'Most verified rev C homes came from one crew, so the comparison mostly measures that crew.',
};

export default function Header({ scenarios, scenariosError, selected, onSelect, actor }: Props) {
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
      <div className="header-row scenario-row">
        <fieldset className="scenario-picker" data-testid="scenario-switcher">
          <legend>Demo scenario</legend>
          <div className="scenario-options" role="radiogroup" aria-label="Demo scenario">
            {scenarios.map((s) => (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={s.id === selected}
                className={s.id === selected ? 'scenario-option active' : 'scenario-option'}
                data-testid={`scenario-option-${s.id}`}
                onClick={() => onSelect(s.id)}
                title={s.description}
              >
                <span className="so-name"><span className="so-radio" aria-hidden="true" />{s.name}</span>
                <span className="so-help">{SCENARIO_HELP[s.id] ?? s.description}</span>
              </button>
            ))}
          </div>
        </fieldset>
        {scenariosError && <span className="error-text">Could not load scenarios: {scenariosError}</span>}
      </div>
    </header>
  );
}
