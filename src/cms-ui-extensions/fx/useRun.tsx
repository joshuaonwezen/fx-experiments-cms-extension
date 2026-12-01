import {Alert, Button, Group, Text} from '@optiaxiom/react';
import type {ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import type {ActionParams, StatusResult} from '@shared/types';
import {useState, type ReactNode} from 'react';

import {call, CallError, errorMessage} from '../common/api';
import type {StatusAction} from './types';

/** An action the backend wants confirmed, and the flag that confirms it on the retry. */
interface Pending {
  action: StatusAction;
  params: Record<string, unknown>;
  busyKey: string;
  message: string;
  confirmField: 'confirmRunning' | 'confirmConflicts';
}

const CONFIRM_FIELD: Record<string, Pending['confirmField']> = {
  confirm_running: 'confirmRunning',
  experiment_running: 'confirmConflicts',
};

/**
 * Runs an action that answers with a fresh status and applies it. A backend that wants a
 * confirmation gets one "Continue anyway" alert; anything else lands in `error`.
 * `busyKey` names the button that is waiting, when one action sits on several rows.
 */
export function useRun(context: ExtensionContext, onStatus: (status: StatusResult) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const run = async <A extends StatusAction>(action: A, params: ActionParams[A], busyKey: string = action): Promise<boolean> => {
    setBusy(busyKey);
    setError(null);
    try {
      onStatus((await call(context, action, params)) as StatusResult);
      setPending(null);
      return true;
    } catch (e) {
      const confirmField = e instanceof CallError ? CONFIRM_FIELD[e.code] : undefined;
      if (confirmField) {
        setPending({action, params: params as Record<string, unknown>, busyKey, message: (e as Error).message, confirmField});
      } else {
        setError(errorMessage(e));
      }
      return false;
    } finally {
      setBusy(null);
    }
  };

  const confirmAlert: ReactNode = pending && (
    <Alert intent="warning">
      <Group flexDirection="column" gap="8">
        <Text fontSize="sm">{pending.message}</Text>
        <Group gap="8">
          <Button
            appearance="primary"
            loading={busy === pending.busyKey}
            onClick={() =>
              void run(
                pending.action,
                {...pending.params, [pending.confirmField]: true} as ActionParams[typeof pending.action],
                pending.busyKey,
              )
            }
            size="sm"
          >
            Continue anyway
          </Button>
          <Button appearance="subtle" onClick={() => setPending(null)} size="sm">
            Cancel
          </Button>
        </Group>
      </Group>
    </Alert>
  );

  return {busy, error, run, confirmAlert};
}
