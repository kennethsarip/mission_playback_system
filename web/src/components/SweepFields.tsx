import { Flex, Text } from '@radix-ui/themes';
import { SWEEPABLE_FIELDS, type SweepField } from 'api/types';
import type { AgentDraft, Errors } from 'scenario/draft';
import { SWEEP_FIELDS, type SweepDraft, sweepValues } from 'scenario/sweep';
import TextInput from './TextInput';
import Panel from './ui/Panel';

type Props = {
  sweep: SweepDraft;
  agents: AgentDraft[];
  errors: Errors;
  onChange: (change: Partial<SweepDraft>) => void;
};

const labelStyle = { display: 'flex', flexDirection: 'column', gap: 2 } as const;

/** The builder's sweep option: run the scenario once per value of one agent's field. */
export default function SweepFields({ sweep, agents, errors, onChange }: Props) {
  const values = sweepValues(sweep);
  const valuesError = errors[SWEEP_FIELDS.values];
  return (
    <Panel title="Sweep" meta="optional">
      <Flex direction="column" gap="3">
        <Flex gap="2" align="center">
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={sweep.enabled} onChange={(e) => onChange({ enabled: e.target.checked })} />
            <Text size="2" weight="medium">Run as a sweep</Text>
          </label>
          <Text size="2" style={{ color: 'var(--text-dim)' }}>
            one run per value of one parameter
          </Text>
        </Flex>
        {sweep.enabled && (
          <Flex gap="4" align="end" wrap="wrap">
            <label style={labelStyle}>
              <Text className="label" style={{ fontSize: 10 }}>
                Swept agent
              </Text>
              <select
                aria-label="Swept agent"
                data-field={SWEEP_FIELDS.agent}
                value={sweep.agentKey ?? ''}
                onChange={(e) => onChange({ agentKey: Number(e.target.value) })}
              >
                {!agents.some((a) => a.key === sweep.agentKey) && <option value="">Pick an agent</option>}
                {agents.map((a) => (
                  <option key={a.key} value={a.key}>
                    {a.name || '(unnamed)'}
                  </option>
                ))}
              </select>
              {errors[SWEEP_FIELDS.agent] && (
                <Text size="1" color="red">
                  {errors[SWEEP_FIELDS.agent]}
                </Text>
              )}
            </label>
            <label style={labelStyle}>
              <Text className="label" style={{ fontSize: 10 }}>
                Swept field
              </Text>
              <select
                aria-label="Swept field"
                data-field={SWEEP_FIELDS.field}
                value={sweep.field}
                onChange={(e) => onChange({ field: e.target.value as SweepField })}
              >
                {SWEEPABLE_FIELDS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              {errors[SWEEP_FIELDS.field] && (
                <Text size="1" color="red">
                  {errors[SWEEP_FIELDS.field]}
                </Text>
              )}
            </label>
            <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'flex', gap: 8 }}>
              <legend style={{ position: 'absolute', clipPath: 'inset(50%)' }}>Values from</legend>
              {(['range', 'list'] as const).map((mode) => (
                <label key={mode} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <input type="radio" name="sweep-mode" checked={sweep.mode === mode} onChange={() => onChange({ mode })} />
                  <Text size="2">{mode === 'range' ? 'Range' : 'List'}</Text>
                </label>
              ))}
            </fieldset>
            {sweep.mode === 'range' ? (
              <>
                <TextInput label="Start" value={sweep.start} fieldId={SWEEP_FIELDS.values} onChange={(start) => onChange({ start })} />
                <TextInput label="Stop" value={sweep.stop} onChange={(stop) => onChange({ stop })} />
                <TextInput label="Count" inputMode="numeric" width="4rem" value={sweep.count} onChange={(count) => onChange({ count })} />
              </>
            ) : (
              <TextInput
                label="Values"
                width="16rem"
                value={sweep.list}
                fieldId={SWEEP_FIELDS.values}
                onChange={(list) => onChange({ list })}
              />
            )}
          </Flex>
        )}
        {sweep.enabled &&
          (valuesError ? (
            <Text size="1" color="red" role="alert">
              {valuesError}
            </Text>
          ) : (
            typeof values !== 'string' && (
              <Text size="1" className="mono" style={{ color: 'var(--text-dim)' }}>
                {values.length} runs: {values.join(', ')}
              </Text>
            )
          ))}
      </Flex>
    </Panel>
  );
}
