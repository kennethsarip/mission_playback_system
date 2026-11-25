import { Box, Button, Callout, Flex, Heading, Text } from '@radix-ui/themes';
import { Link, useNavigate } from 'react-router-dom';
import { MAX_AGENTS } from 'api/types';
import AgentFields from 'components/AgentFields';
import SweepFields from 'components/SweepFields';
import TextInput from 'components/TextInput';
import { useScenarioBuilder } from 'hooks/useScenarioBuilder';
import { Routes } from 'routes';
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

  return (
    <Box p="5" style={{ maxWidth: 1100, margin: '0 auto' }}>
      <Flex justify="between" align="center" mb="4" gap="3" wrap="wrap">
        <Heading as="h1" size="7">
          New simulation
        </Heading>
        <Link to={Routes.HISTORY}>Run history</Link>
      </Flex>
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          focusFirstError(await b.submit());
        }}
      >
        <Flex direction="column" gap="4">
          <Flex gap="4" align="end" wrap="wrap">
            <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Text size="1" color="gray">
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
            <Text size="2" color="gray">
              {preset.description}
            </Text>
          )}
          {b.presetError && (
            <Callout.Root color="amber" role="alert">
              <Callout.Text>Presets are unavailable ({b.presetError}). You can still build a scenario.</Callout.Text>
            </Callout.Root>
          )}

          <Heading as="h2" size="4">
            Agents ({draft.agents.length} of {MAX_AGENTS})
          </Heading>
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
          <SweepFields sweep={b.sweep} agents={draft.agents} errors={errors} onChange={b.setSweep} />
          <Flex gap="3" align="center">
            <Button
              type="button"
              variant="soft"
              disabled={draft.agents.length >= MAX_AGENTS}
              onClick={b.addAgent}
            >
              Add agent
            </Button>
            <Button type="submit" disabled={b.submitting}>
              {b.submitting ? 'Starting…' : label}
            </Button>
          </Flex>
          {errors[FORM_ERROR] && (
            <Callout.Root color="red" role="alert">
              <Callout.Text>{errors[FORM_ERROR]}</Callout.Text>
            </Callout.Root>
          )}
        </Flex>
      </form>
    </Box>
  );
}
