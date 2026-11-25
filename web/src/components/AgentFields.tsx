import { Button, Card, Flex, Text } from '@radix-ui/themes';
import { memo } from 'react';
import { type AgentDraft, AXES, agentField, type Errors } from 'scenario/draft';
import TextInput from './TextInput';

type Props = {
  agent: AgentDraft;
  index: number;
  errors: Errors;
  canRemove: boolean;
  onChange: (agent: AgentDraft) => void;
  onRemove: (key: number) => void;
};

/** One agent's name, initial position/velocity and mass. */
function AgentFields({ agent, index, errors, canRemove, onChange, onRemove }: Props) {
  // Screen readers hear "Agent 2 position x" even while the name field is empty or invalid.
  const who = agent.name || `Agent ${index + 1}`;
  const field = (...path: string[]) => agentField(agent.key, ...path);
  return (
    <Card asChild>
      <fieldset style={{ border: 0, margin: 0 }}>
        <legend style={{ position: 'absolute', clipPath: 'inset(50%)' }}>{`Agent ${who}`}</legend>
        <Flex gap="4" wrap="wrap" align="start">
          <TextInput
            label="Name"
            name={`Agent ${index + 1} name`}
            inputMode="text"
            width="9rem"
            value={agent.name}
            error={errors[field('name')]}
            fieldId={field('name')}
            onChange={(name) => onChange({ ...agent, name })}
          />
          {(['position', 'velocity'] as const).map((vec) => (
            <Flex key={vec} direction="column" gap="1">
              <Text size="1" weight="bold">
                {vec === 'position' ? 'Position' : 'Velocity'}
              </Text>
              <Flex gap="2">
                {AXES.map((axis) => (
                  <TextInput
                    key={axis}
                    label={axis}
                    name={`${who} ${vec} ${axis}`}
                    value={agent[vec][axis]}
                    error={errors[field(vec, axis)]}
                    fieldId={field(vec, axis)}
                    onChange={(text) => onChange({ ...agent, [vec]: { ...agent[vec], [axis]: text } })}
                  />
                ))}
              </Flex>
            </Flex>
          ))}
          <TextInput
            label="Mass"
            name={`${who} mass`}
            value={agent.mass}
            error={errors[field('mass')]}
            fieldId={field('mass')}
            onChange={(mass) => onChange({ ...agent, mass })}
          />
          <Button
            type="button"
            variant="soft"
            color="red"
            disabled={!canRemove}
            aria-label={`Remove ${who}`}
            style={{ alignSelf: 'center' }}
            onClick={() => onRemove(agent.key)}
          >
            Remove
          </Button>
        </Flex>
      </fieldset>
    </Card>
  );
}

/** The errors on one agent's fields: a card re-renders only when these (or its props) change. */
function ownErrors({ agent, errors }: Props): string {
  const prefix = agentField(agent.key, '');
  return Object.entries(errors)
    .filter(([field]) => field.startsWith(prefix))
    .map(([field, message]) => `${field}=${message}`)
    .join('\n');
}

export default memo(
  AgentFields,
  (a, b) =>
    a.agent === b.agent &&
    a.index === b.index &&
    a.canRemove === b.canRemove &&
    a.onChange === b.onChange &&
    a.onRemove === b.onRemove &&
    ownErrors(a) === ownErrors(b),
);
