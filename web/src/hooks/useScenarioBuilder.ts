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
import { defaultSweep, placeSweepErrors, retarget, type SweepDraft, toSweepCreate, validateSweep } from 'scenario/sweep';
import { runPath, sweepPath } from 'routes';

const EMPTY: ScenarioDraft = addAgent({ agents: [], iterations: '500', seed: '', nextKey: 0 });

/** State and actions of the scenario builder: presets, the draft (and an optional sweep over it),
 *  its errors, submitting. `onCreated` gets the page to open: the run's, or the sweep's. */
export function useScenarioBuilder(onCreated: (path: string) => void) {
  const [presets, setPresets] = useState<Preset[] | null>(null);
  const [presetError, setPresetError] = useState<string | null>(null);
  const [presetId, setPresetId] = useState('');
  const [draft, setDraft] = useState<ScenarioDraft>(EMPTY);
  const [sweep, setSweepState] = useState<SweepDraft>(() => defaultSweep(EMPTY));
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
          const first = draftFromScenario(list[0].scenario);
          setDraft(first);
          setSweepState(defaultSweep(first));
        }
      })
      .catch((err: unknown) => live && setPresetError(String((err as Error).message)));
    return () => {
      live = false;
    };
  }, []);

  const clientErrors = useMemo(() => ({ ...validate(draft), ...validateSweep(draft, sweep) }), [draft, sweep]);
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
      const next = draftFromScenario(preset.scenario, Number(draft.iterations) || undefined, draft.seed);
      edit(() => next);
      setSweepState((s) => ({ ...defaultSweep(next), enabled: s.enabled }));
    },
    [presets, edit, draft.iterations, draft.seed],
  );

  // Picking another agent or field suggests a range around its current value.
  const setSweep = useCallback(
    (change: Partial<SweepDraft>) => {
      setServerErrors({});
      setSweepState((s) => {
        const next = { ...s, ...change };
        const moved = 'agentKey' in change || 'field' in change;
        return moved ? retarget(draft, next) : next;
      });
    },
    [draft],
  );

  const submit = useCallback(async (): Promise<Errors> => {
    if (Object.keys(clientErrors).length) return clientErrors;
    setSubmitting(true);
    try {
      if (sweep.enabled) {
        const created = await api.createSweep(toSweepCreate(draft, sweep));
        onCreated(sweepPath(created.id));
      } else {
        const run = await api.createRun(toRunCreate(draft));
        onCreated(runPath(run.id));
      }
      return {};
    } catch (err) {
      const place = sweep.enabled ? placeSweepErrors : placeServerErrors;
      const what = sweep.enabled ? 'sweep' : 'run';
      const placed =
        err instanceof ApiError && err.fieldErrors.length
          ? place(draft, err.fieldErrors)
          : { [FORM_ERROR]: `Could not start the ${what}: ${(err as Error).message}` };
      setServerErrors(placed);
      return placed;
    } finally {
      setSubmitting(false);
    }
  }, [clientErrors, draft, sweep, onCreated]);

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
    sweep,
    setSweep,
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
