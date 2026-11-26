import { Box, Button, Callout, Flex, Text } from '@radix-ui/themes';
import { useNavigate } from 'react-router-dom';
import { MAX_AGENTS } from 'api/types';
import AgentFields from 'components/AgentFields';
import ScenarioPreview from 'components/ScenarioPreview';
import SweepFields from 'components/SweepFields';
import TextInput from 'components/TextInput';
import PageHeader from 'components/ui/PageHeader';
import Panel from 'components/ui/Panel';
import { useScenarioBuilder } from 'hooks/useScenarioBuilder';
import { type Errors, FORM_ERROR } from 'scenario/draft';
import { sweepValues } from 'scenario/sweep';

function focusFirstError(errors: Errors) {
  for (const field of Object.keys(errors)) {
    const input = document.querySelector<HTMLElement>(`[data-field="${field}"]`);
    if (input) return input.focus();
  }
}

/** `/`: build an N-agent scenario (or start from a preset) and launch it as a run. */
export default function ScenarioBuilderPage() {
  const navigate = useNavigate();
  const b = useScenarioBuilder(navigate);
  const { draft, errors } = b;
  const preset = b.presets?.find((p) => p.id === b.presetId);
  const values = sweepValues(b.sweep);
  const sweepLabel = typeof values === 'string' ? 'Run sweep' : `Run sweep (${values.length} runs)`;
  const label = b.sweep.enabled ? sweepLabel : 'Run simulation';

  const agents = `Agents (${draft.agents.length} of ${MAX_AGENTS})`;

  return (
    <Box>
      <PageHeader
        crumbs={['Simulate', 'New']}
        title="New simulation"
        description="Start from a preset or build your own: 1–32 bodies with G = 1. Run it once, or sweep one parameter across several runs."
      />
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          focusFirstError(await b.submit());
        }}
      >
        <div className="builder-grid">
          <Flex direction="column" gap="3" style={{ minWidth: 0 }}>
            <Panel title="Scenario">
              <Flex gap="4" align="end" wrap="wrap">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <Text className="label" style={{ fontSize: 10 }}>
                    Preset
                  </Text>
                  <select
                    value={b.presetId}
                    disabled={!b.presets?.length}
                    onChange={(e) => b.choosePreset(e.target.value)}
                  >
                    {b.presets === null && <option value="">Loading presets…</option>}
                    {b.presets?.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <TextInput
                  label="Iterations"
                  inputMode="numeric"
                  value={draft.iterations}
                  error={errors.iterations}
                  fieldId="iterations"
                  onChange={b.setIterations}
                />
                <TextInput
                  label="Seed (optional)"
                  inputMode="numeric"
                  value={draft.seed}
                  error={errors.seed}
                  fieldId="seed"
                  onChange={b.setSeed}
                />
              </Flex>
              {preset && (
                <Text as="p" size="2" mt="3" mb="0" style={{ color: 'var(--text-dim)' }}>
                  {preset.description}
                </Text>
              )}
              {b.presetError && (
                <Callout.Root color="amber" role="alert" mt="3">
                  <Callout.Text>Presets are unavailable ({b.presetError}). You can still build a scenario.</Callout.Text>
                </Callout.Root>
              )}
            </Panel>

            <Panel title={agents} meta="position · velocity · mass">
              <Flex direction="column" gap="2">
                {draft.agents.map((agent, index) => (
                  <AgentFields
                    key={agent.key}
                    agent={agent}
                    index={index}
                    errors={errors}
                    canRemove={draft.agents.length > 1}
                    onChange={b.changeAgent}
                    onRemove={b.removeAgent}
                  />
                ))}
                <div>
                  <Button
                    type="button"
                    variant="soft"
                    color="gray"
                    disabled={draft.agents.length >= MAX_AGENTS}
                    onClick={b.addAgent}
                  >
                    Add agent
                  </Button>
                </div>
              </Flex>
            </Panel>

            <SweepFields sweep={b.sweep} agents={draft.agents} errors={errors} onChange={b.setSweep} />
          </Flex>

          <Flex direction="column" gap="3" className="builder-aside">
            <Panel title="Preview" meta="x–y · t = 0" flush>
              <ScenarioPreview draft={draft} />
            </Panel>
            <Button type="submit" size="3" disabled={b.submitting}>
              {b.submitting ? 'Starting…' : label}
            </Button>
            {errors[FORM_ERROR] && (
              <Callout.Root color="red" role="alert">
                <Callout.Text>{errors[FORM_ERROR]}</Callout.Text>
              </Callout.Root>
            )}
          </Flex>
        </div>
      </form>
    </Box>
  );
}
