import { Text, TextField } from '@radix-ui/themes';
import { useId } from 'react';

type Props = {
  label: string;
  /** The accessible name when the visible label alone is ambiguous ("x" → "Moon position x"). */
  name?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  inputMode?: 'decimal' | 'numeric' | 'text';
  width?: string;
  fieldId?: string;
};

/** A labelled text input with its error shown below it and announced with the field. */
export default function TextInput({
  label,
  name,
  value,
  onChange,
  error,
  inputMode = 'decimal',
  width = '7rem',
  fieldId,
}: Props) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <label htmlFor={id} style={{ display: 'flex', flexDirection: 'column', gap: 2, width }}>
      <Text className="label" style={{ fontSize: 10 }}>
        {label}
      </Text>
      <TextField.Root
        id={id}
        size="1"
        className="mono"
        value={value}
        inputMode={inputMode}
        aria-label={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        data-field={fieldId}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && (
        <Text id={errorId} size="1" color="red">
          {error}
        </Text>
      )}
    </label>
  );
}
