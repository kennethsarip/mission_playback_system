import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, api } from 'api/client';
import type { Preset } from 'api/types';
import {
  type AgentDraft,
  addAgent,
  draftFromScenario,
  type Errors,
  FORM_ERROR,
  placeServerErrors,
  removeAgent,
  type ScenarioDraft,
  toRunCreate,
  updateAgent,
  validate,
} from 'scenario/draft';

const EMPTY: ScenarioDraft = addAgent({ agents: [], iterations: '500', seed: '', nextKey: 0 });

/** State and actions of the scenario builder: presets, the draft, its errors, submitting. */
export function useScenarioBuilder(onCreated: (runId: string) => void) {
  const [presets, setPresets] = useState<Preset[] | null>(null);
  const [presetError, setPresetError] = useState<string | null>(null);
  const [presetId, setPresetId] = useState('');
  const [draft, setDraft] = useState<ScenarioDraft>(EMPTY);
  const [serverErrors, setServerErrors] = useState<Errors>({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .presets()
      .then((list) => {
        if (!live) return;
        setPresets(list);
        if (list.length) {
          setPresetId(list[0].id);
          setDraft(draftFromScenario(list[0].scenario));
        }
      })
      .catch((err: unknown) => live && setPresetError(String((err as Error).message)));
    return () => {
      live = false;
    };
  }, []);

  const clientErrors = useMemo(() => validate(draft), [draft]);
  const errors = useMemo(() => ({ ...serverErrors, ...clientErrors }), [serverErrors, clientErrors]);

  // Any edit makes the server's verdict stale.
  const edit = useCallback((next: (d: ScenarioDraft) => ScenarioDraft) => {
    setServerErrors({});
    setDraft(next);
  }, []);

  const choosePreset = useCallback(
    (id: string) => {
      const preset = presets?.find((p) => p.id === id);
      if (!preset) return;
      setPresetId(id);
      edit((d) => draftFromScenario(preset.scenario, Number(d.iterations) || undefined, d.seed));
    },
    [presets, edit],
  );

  const submit = useCallback(async (): Promise<Errors> => {
    if (Object.keys(clientErrors).length) return clientErrors;
    setSubmitting(true);
    try {
      const run = await api.createRun(toRunCreate(draft));
      onCreated(run.id);
      return {};
    } catch (err) {
      const placed =
        err instanceof ApiError && err.fieldErrors.length
          ? placeServerErrors(draft, err.fieldErrors)
          : { [FORM_ERROR]: `Could not start the run: ${(err as Error).message}` };
      setServerErrors(placed);
      return placed;
    } finally {
      setSubmitting(false);
    }
  }, [clientErrors, draft, onCreated]);

  // Stable identities, so a memoized agent card re-renders only when its own data changes.
  const changeAgent = useCallback(
    (agent: AgentDraft) => edit((d) => updateAgent(d, agent.key, () => agent)),
    [edit],
  );
  const dropAgent = useCallback((key: number) => edit((d) => removeAgent(d, key)), [edit]);

  return {
    presets,
    presetError,
    presetId,
    choosePreset,
    draft,
    errors,
    submitting,
    submit,
    setIterations: (iterations: string) => edit((d) => ({ ...d, iterations })),
    setSeed: (seed: string) => edit((d) => ({ ...d, seed })),
    addAgent: () => edit(addAgent),
    removeAgent: dropAgent,
    changeAgent,
  };
}
